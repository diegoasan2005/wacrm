import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { errorResponse, isPayrollAdmin } from "@/lib/payroll/api";

const t = getT("Api");

// ============================================================
// GET   /api/payroll/loans/[userId] — detalle de una especialista:
//       préstamos (activos e inactivos, con abonado/saldo por
//       concepto) y abonos (con a qué concepto y a qué liquidación
//       aplicaron). Los totales cuentan SOLO los activos.
//       Admin: cualquiera. Agente: solo el suyo.
// PATCH /api/payroll/loans/[userId] — inactivar/reactivar
//       { loan_id | payment_id, active: boolean } (admin+).
//       Un abono aplicado en una liquidación finalizada NO se puede
//       inactivar (regla del dueño: ese pago ya no se puede afectar).
// ============================================================

export async function GET(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const { userId } = await params;
    const ctx = await getCurrentAccount();
    const admin = isPayrollAdmin(ctx);
    if (!admin && userId !== ctx.userId) {
      return errorResponse("Solo puedes ver tus propios préstamos", 403);
    }
    const [loansRes, paymentsRes, profilesRes] = await Promise.all([
      ctx.supabase
        .from("payroll_loans")
        .select("id, loan_date, value, description, active")
        .eq("account_id", ctx.accountId)
        .eq("assigned_user_id", userId)
        .order("loan_date", { ascending: false })
        .order("created_at", { ascending: false }),
      ctx.supabase
        .from("payroll_loan_payments")
        .select("id, payment_date, value, description, loan_id, applied_period_id, active")
        .eq("account_id", ctx.accountId)
        .eq("assigned_user_id", userId)
        .order("payment_date", { ascending: false })
        .order("created_at", { ascending: false }),
      ctx.supabase
        .from("profiles")
        .select("user_id, full_name")
        .eq("account_id", ctx.accountId)
        .eq("user_id", userId)
        .maybeSingle(),
    ]);
    if (loansRes.error || paymentsRes.error || profilesRes.error) {
      const err = loansRes.error ?? paymentsRes.error ?? profilesRes.error;
      console.error("[GET /api/payroll/loans/:userId] fetch error:", err);
      return NextResponse.json(
        { error: t("agenda.appointmentLoadFailed") },
        { status: 500 },
      );
    }

    const loans = (loansRes.data ?? []).map((l) => ({ ...l, value: Number(l.value) || 0, active: l.active !== false }));
    const payments = (paymentsRes.data ?? []).map((p) => ({
      ...p,
      value: Number(p.value) || 0,
      active: p.active !== false,
    }));
    // Totales y "abonado" por concepto: SOLO los activos.
    const paidByLoan = new Map<string, number>();
    let paymentsTotal = 0;
    for (const p of payments) {
      if (!p.active) continue;
      paymentsTotal += p.value;
      if (p.loan_id) {
        paidByLoan.set(p.loan_id, (paidByLoan.get(p.loan_id) ?? 0) + p.value);
      }
    }
    const loansTotal = loans.reduce((s, l) => s + (l.active ? l.value : 0), 0);
    const name =
      (profilesRes.data as { full_name: string | null } | null)?.full_name ||
      userId.slice(0, 8);

    return NextResponse.json({
      user_id: userId,
      name,
      loans: loans.map((l) => ({
        ...l,
        paid: paidByLoan.get(l.id) ?? 0,
        saldo: l.value - (paidByLoan.get(l.id) ?? 0),
      })),
      payments,
      loans_total: loansTotal,
      payments_total: paymentsTotal,
      saldo: loansTotal - paymentsTotal,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(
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
      loan_id?: string;
      payment_id?: string;
      active?: boolean;
    };
    const active = body.active !== false; // default true (reactivar)
    if (body.loan_id) {
      const { error } = await ctx.supabase
        .from("payroll_loans")
        .update({ active })
        .eq("account_id", ctx.accountId)
        .eq("assigned_user_id", userId)
        .eq("id", body.loan_id);
      if (error) return errorResponse(error.message, 500);
      return NextResponse.json({ ok: true });
    }
    if (body.payment_id) {
      const { data: payment, error: loadError } = await ctx.supabase
        .from("payroll_loan_payments")
        .select("id, applied_period_id")
        .eq("account_id", ctx.accountId)
        .eq("assigned_user_id", userId)
        .eq("id", body.payment_id)
        .maybeSingle();
      if (loadError || !payment) return errorResponse("Abono no encontrado", 404);
      if (!active && (payment as { applied_period_id: string | null }).applied_period_id) {
        return errorResponse(
          "Ese abono quedó aplicado en una liquidación finalizada y no se puede inactivar",
          400,
        );
      }
      const { error } = await ctx.supabase
        .from("payroll_loan_payments")
        .update({ active })
        .eq("id", body.payment_id);
      if (error) return errorResponse(error.message, 500);
      return NextResponse.json({ ok: true });
    }
    return errorResponse("loan_id o payment_id requerido");
  } catch (err) {
    return toErrorResponse(err);
  }
}
