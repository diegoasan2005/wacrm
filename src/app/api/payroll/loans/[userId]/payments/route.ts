import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { errorResponse, isPayrollAdmin } from "@/lib/payroll/api";

// ============================================================
// POST   /api/payroll/loans/[userId]/payments — registrar abono
//        { payment_date, value, description, loan_id? }
//        loan_id NULL = abono GENERAL (solo saldo global); con
//        loan_id queda ligado al concepto (saldo particular).
// DELETE /api/payroll/loans/[userId]/payments?payment_id=
//        Los abonos ya aplicados en una liquidación finalizada no
//        se pueden borrar (historia de la liquidación).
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
    if (body.loan_id) {
      const { data: loan, error: loanError } = await ctx.supabase
        .from("payroll_loans")
        .select("id")
        .eq("account_id", ctx.accountId)
        .eq("assigned_user_id", userId)
        .eq("id", body.loan_id)
        .maybeSingle();
      if (loanError || !loan) {
        return errorResponse("Préstamo no válido para esta especialista", 400);
      }
      loanId = body.loan_id;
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
    const paymentId = new URL(request.url).searchParams.get("payment_id") || "";
    if (!paymentId) return errorResponse("payment_id requerido");
    const { data: payment, error: loadError } = await ctx.supabase
      .from("payroll_loan_payments")
      .select("id, applied_period_id")
      .eq("account_id", ctx.accountId)
      .eq("assigned_user_id", userId)
      .eq("id", paymentId)
      .maybeSingle();
    if (loadError || !payment) return errorResponse("Abono no encontrado", 404);
    if ((payment as { applied_period_id: string | null }).applied_period_id) {
      return errorResponse(
        "Ese abono quedó aplicado en una liquidación finalizada y no se puede borrar",
        400,
      );
    }
    const { error } = await ctx.supabase
      .from("payroll_loan_payments")
      .delete()
      .eq("id", paymentId);
    if (error) return errorResponse(error.message, 500);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
