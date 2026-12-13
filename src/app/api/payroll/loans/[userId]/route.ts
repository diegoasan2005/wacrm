import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { errorResponse, isPayrollAdmin } from "@/lib/payroll/api";

const t = getT("Api");

// ============================================================
// GET    /api/payroll/loans/[userId] — detalle de una especialista:
//        préstamos con abonado/saldo por concepto, abonos (con a qué
//        concepto y a qué liquidación aplicaron) y totales.
//        Admin: cualquiera. Agente: solo el suyo.
// DELETE /api/payroll/loans/[userId]?loan_id= — quitar préstamo
//        (admin+); sus abonos quedan como generales (historia).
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
        .select("id, loan_date, value, description")
        .eq("account_id", ctx.accountId)
        .eq("assigned_user_id", userId)
        .order("loan_date", { ascending: true })
        .order("created_at", { ascending: true }),
      ctx.supabase
        .from("payroll_loan_payments")
        .select("id, payment_date, value, description, loan_id, applied_period_id")
        .eq("account_id", ctx.accountId)
        .eq("assigned_user_id", userId)
        .order("payment_date", { ascending: true })
        .order("created_at", { ascending: true }),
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

    const loans = (loansRes.data ?? []).map((l) => ({ ...l, value: Number(l.value) || 0 }));
    const payments = (paymentsRes.data ?? []).map((p) => ({
      ...p,
      value: Number(p.value) || 0,
    }));
    const paidByLoan = new Map<string, number>();
    let paymentsTotal = 0;
    for (const p of payments) {
      paymentsTotal += p.value;
      if (p.loan_id) {
        paidByLoan.set(p.loan_id, (paidByLoan.get(p.loan_id) ?? 0) + p.value);
      }
    }
    const loansTotal = loans.reduce((s, l) => s + l.value, 0);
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

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const { userId } = await params;
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const loanId = new URL(request.url).searchParams.get("loan_id") || "";
    if (!loanId) return errorResponse("loan_id requerido");
    const { error } = await ctx.supabase
      .from("payroll_loans")
      .delete()
      .eq("account_id", ctx.accountId)
      .eq("assigned_user_id", userId)
      .eq("id", loanId);
    if (error) return errorResponse(error.message, 500);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
