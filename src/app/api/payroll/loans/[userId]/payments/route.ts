import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { errorResponse, isPayrollAdmin } from "@/lib/payroll/api";

// ============================================================
// POST /api/payroll/loans/[userId]/payments — registrar abono
//      { payment_date, value, description, loan_id? }
//      loan_id NULL = abono GENERAL (solo saldo global); con
//      loan_id queda ligado al concepto (saldo particular).
// Los abonos errados NO se borran: se inactivan con PATCH en
// /api/payroll/loans/[userId] — los ya aplicados en liquidaciones
// finalizadas no se pueden tocar (regla del dueño).
// ============================================================

export async function POST(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const { userId } = await params;
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const body = (await request.json().catch(() => ({}))) as {
      payment_date?: string;
      value?: number;
      description?: string;
      loan_id?: string | null;
    };
    const value = Math.max(0, Number(body.value) || 0);
    if (!body.payment_date || !value) {
      return errorResponse("payment_date y value (> 0) requeridos");
    }
    let loanId: string | null = null;
    let loanSaldo: number | null = null;
    let globalSaldo: number | null = null;
    if (body.loan_id) {
      const { data: loan, error: loanError } = await ctx.supabase
        .from("payroll_loans")
        .select("id, value")
        .eq("account_id", ctx.accountId)
        .eq("assigned_user_id", userId)
        .eq("id", body.loan_id)
        .maybeSingle();
      if (loanError || !loan) {
        return errorResponse("Préstamo no válido para esta especialista", 400);
      }
      loanId = body.loan_id;
      // Saldo del préstamo específico (solo abonos activos).
      const { data: linked } = await ctx.supabase
        .from("payroll_loan_payments")
        .select("value")
        .eq("account_id", ctx.accountId)
        .eq("loan_id", loanId)
        .eq("active", true);
      const paid = (linked ?? []).reduce((s, p) => s + (Number(p.value) || 0), 0);
      loanSaldo = (Number(loan.value) || 0) - paid;
      if (value > loanSaldo) {
        return errorResponse(
          `El abono supera el saldo del préstamo (saldo: $ ${loanSaldo.toLocaleString("es-CO")})`,
        );
      }
    } else {
      // Abono GENERAL: no puede superar el SALDO GLOBAL (solo activos).
      const [loansRes, paysRes] = await Promise.all([
        ctx.supabase
          .from("payroll_loans")
          .select("value")
          .eq("account_id", ctx.accountId)
          .eq("assigned_user_id", userId)
          .eq("active", true),
        ctx.supabase
          .from("payroll_loan_payments")
          .select("value")
          .eq("account_id", ctx.accountId)
          .eq("assigned_user_id", userId)
          .eq("active", true),
      ]);
      const loansTotal = (loansRes.data ?? []).reduce((s, l) => s + (Number(l.value) || 0), 0);
      const paysTotal = (paysRes.data ?? []).reduce((s, p) => s + (Number(p.value) || 0), 0);
      globalSaldo = loansTotal - paysTotal;
      if (value > globalSaldo) {
        return errorResponse(
          `El abono supera el saldo global (saldo: $ ${globalSaldo.toLocaleString("es-CO")})`,
        );
      }
    }
    // Anti doble-clic: rechazar un abono IDÉNTICO creado en los
    // últimos 60 segundos (mismo día, valor, descripción y concepto).
    const sixtyAgo = new Date(Date.now() - 60_000).toISOString();
    const { data: recent } = await ctx.supabase
      .from("payroll_loan_payments")
      .select("id")
      .eq("account_id", ctx.accountId)
      .eq("assigned_user_id", userId)
      .eq("payment_date", body.payment_date)
      .eq("value", value)
      .eq("description", body.description || "")
      .eq("loan_id", loanId)
      .gte("created_at", sixtyAgo)
      .limit(1);
    if (recent && recent.length > 0) {
      return errorResponse("Abono idéntico registrado hace unos segundos — recarga para confirmar", 409);
    }

    const { data, error } = await ctx.supabase
      .from("payroll_loan_payments")
      .insert({
        account_id: ctx.accountId,
        assigned_user_id: userId,
        loan_id: loanId,
        payment_date: body.payment_date,
        value,
        description: body.description || "",
        created_by: ctx.userId,
      })
      .select("id")
      .single();
    if (error || !data) {
      console.error("[POST /api/payroll/loans/:userId/payments] error:", error);
      return errorResponse(error?.message || "No se pudo registrar el abono", 500);
    }
    return NextResponse.json({ id: data.id });
  } catch (err) {
    return toErrorResponse(err);
  }
}
