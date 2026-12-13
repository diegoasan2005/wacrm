import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { errorResponse, isPayrollAdmin } from "@/lib/payroll/api";

const t = getT("Api");

// ============================================================
// GET  /api/payroll/loans — resumen por especialista:
//      total préstamos, total abonos, SALDO global.
//      Admin: todos los miembros. Agente: solo el suyo.
// POST /api/payroll/loans — nuevo préstamo (admin+).
// ============================================================

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const admin = isPayrollAdmin(ctx);
    let loansQuery = ctx.supabase
      .from("payroll_loans")
      .select("assigned_user_id, value")
      .eq("account_id", ctx.accountId)
      .eq("active", true);
    let paymentsQuery = ctx.supabase
      .from("payroll_loan_payments")
      .select("assigned_user_id, value")
      .eq("account_id", ctx.accountId)
      .eq("active", true);
    if (!admin) {
      loansQuery = loansQuery.eq("assigned_user_id", ctx.userId);
      paymentsQuery = paymentsQuery.eq("assigned_user_id", ctx.userId);
    }
    const [loansRes, paymentsRes, profilesRes] = await Promise.all([
      loansQuery,
      paymentsQuery,
      // Roster: especialistas "Visible en agenda" (NULL = visible) —
      // así el detalle es alcanzable incluso sin préstamos registrados.
      ctx.supabase
        .from("profiles")
        .select("user_id, full_name, show_in_agenda")
        .eq("account_id", ctx.accountId)
        .or("show_in_agenda.eq.true,show_in_agenda.is.null")
        .order("full_name", { ascending: true }),
    ]);
    if (loansRes.error || paymentsRes.error || profilesRes.error) {
      const err = loansRes.error ?? paymentsRes.error ?? profilesRes.error;
      console.error("[GET /api/payroll/loans] fetch error:", err);
      return NextResponse.json(
        { error: t("agenda.appointmentLoadFailed") },
        { status: 500 },
      );
    }

    const nameOf = new Map(
      (profilesRes.data ?? []).map((p) => [p.user_id, p.full_name || p.user_id.slice(0, 8)]),
    );
    const loansByUser = new Map<string, number>();
    for (const l of loansRes.data ?? []) {
      loansByUser.set(l.assigned_user_id, (loansByUser.get(l.assigned_user_id) ?? 0) + (Number(l.value) || 0));
    }
    const paymentsByUser = new Map<string, number>();
    for (const p of paymentsRes.data ?? []) {
      paymentsByUser.set(p.assigned_user_id, (paymentsByUser.get(p.assigned_user_id) ?? 0) + (Number(p.value) || 0));
    }

    // Equipo de agenda + cualquiera con actividad histórica (aunque
    // hoy esté oculto de la agenda, sus préstamos siguen ahí).
    const userIds = new Set<string>(
      (profilesRes.data ?? []).map((p) => p.user_id),
    );
    for (const l of loansRes.data ?? []) userIds.add(l.assigned_user_id);
    for (const p of paymentsRes.data ?? []) userIds.add(p.assigned_user_id);
    if (!admin) {
      userIds.clear();
      userIds.add(ctx.userId);
    }
    const rows = [...userIds]
      .map((user_id) => {
        const loansTotal = loansByUser.get(user_id) ?? 0;
        const paymentsTotal = paymentsByUser.get(user_id) ?? 0;
        return {
          user_id,
          name: nameOf.get(user_id) ?? user_id.slice(0, 8),
          loans_total: loansTotal,
          payments_total: paymentsTotal,
          saldo: loansTotal - paymentsTotal,
        };
      })
      .sort((a, b) => b.saldo - a.saldo);

    return NextResponse.json({ rows });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const body = (await request.json().catch(() => ({}))) as {
      assigned_user_id?: string;
      loan_date?: string;
      value?: number;
      description?: string;
    };
    const userId = body.assigned_user_id || "";
    const value = Math.max(0, Number(body.value) || 0);
    if (!userId || !body.loan_date || !value) {
      return errorResponse("assigned_user_id, loan_date y value (> 0) requeridos");
    }
    // Anti doble-clic: rechazar un préstamo IDÉNTICO creado en los
    // últimos 60 segundos (misma especialista, fecha, valor y descripción).
    const sixtyAgo = new Date(Date.now() - 60_000).toISOString();
    const { data: recent } = await ctx.supabase
      .from("payroll_loans")
      .select("id")
      .eq("account_id", ctx.accountId)
      .eq("assigned_user_id", userId)
      .eq("loan_date", body.loan_date)
      .eq("value", value)
      .eq("description", body.description || "")
      .gte("created_at", sixtyAgo)
      .limit(1);
    if (recent && recent.length > 0) {
      return errorResponse("Préstamo idéntico registrado hace unos segundos — recarga para confirmar", 409);
    }

    const { data, error } = await ctx.supabase
      .from("payroll_loans")
      .insert({
        account_id: ctx.accountId,
        assigned_user_id: userId,
        loan_date: body.loan_date,
        value,
        description: body.description || "",
        created_by: ctx.userId,
      })
      .select("id")
      .single();
    if (error || !data) {
      console.error("[POST /api/payroll/loans] error:", error);
      return errorResponse(error?.message || t("agenda.appointmentLoadFailed"), 500);
    }
    return NextResponse.json({ id: data.id });
  } catch (err) {
    return toErrorResponse(err);
  }
}
