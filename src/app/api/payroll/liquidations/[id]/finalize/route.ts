import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { errorResponse, isPayrollAdmin } from "@/lib/payroll/api";

const t = getT("Api");

// ============================================================
// POST /api/payroll/liquidations/[id]/finalize
// { deductions: [{ loan_id?, description, value }], paid_note? }
//
// DRAFT → PAID. Las deducciones ligadas a préstamos crean abonos
// (payroll_loan_payments con applied_period_id) — el saldo del
// préstamo baja automáticamente. paid_amount = comisión − deducciones.
// ============================================================

interface DeductionInput {
  loan_id?: string | null;
  description?: string;
  value?: number;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const body = (await request.json().catch(() => ({}))) as {
      deductions?: DeductionInput[];
      paid_note?: string;
    };
    const deductions = Array.isArray(body.deductions) ? body.deductions : [];

    const { data: period, error: periodError } = await ctx.supabase
      .from("payroll_periods")
      .select("id, account_id, assigned_user_id, date_to, commission_pct, status")
      .eq("account_id", ctx.accountId)
      .eq("id", id)
      .maybeSingle();
    if (periodError || !period) {
      return errorResponse("Liquidación no encontrada", 404);
    }
    const p = period as {
      id: string;
      account_id: string;
      assigned_user_id: string;
      date_to: string;
      commission_pct: string | number;
      status: string;
    };
    if (p.status !== "DRAFT") {
      return errorResponse("Esta liquidación ya está PAGADA", 400);
    }

    // Comisión = (Σ líneas que computan) × % — las líneas sobrantes sin
    // decidir NO computan; las PAID_NOW sí (se pagan dentro).
    const { data: lines, error: linesError } = await ctx.supabase
      .from("payroll_period_lines")
      .select("value, surplus, settled_mode")
      .eq("period_id", id);
    if (linesError) return errorResponse(linesError.message, 500);
    const servicesTotal = (lines ?? []).reduce((s, l) => {
      if (l.surplus && l.settled_mode !== "PAID_NOW") return s;
      return s + (Number(l.value) || 0);
    }, 0);
    const pct = Number(p.commission_pct) || 0;
    const commission = servicesTotal * (pct / 100);

    // Validar saldos ANTES de insertar nada: ninguna deducción puede
    // superar el saldo de su préstamo (acumulado dentro del lote).
    const [loansValRes, paysValRes] = await Promise.all([
      ctx.supabase
        .from("payroll_loans")
        .select("id, value, description")
        .eq("account_id", p.account_id)
        .eq("assigned_user_id", p.assigned_user_id)
        .eq("active", true),
      ctx.supabase
        .from("payroll_loan_payments")
        .select("loan_id, value")
        .eq("account_id", p.account_id)
        .eq("assigned_user_id", p.assigned_user_id)
        .eq("active", true),
    ]);
    if (loansValRes.error || paysValRes.error) {
      const err = loansValRes.error ?? paysValRes.error;
      console.error("[POST .../finalize] saldo fetch error:", err);
      return errorResponse(err?.message || t("agenda.appointmentLoadFailed"), 500);
    }
    const paidByLoanVal = new Map<string, number>();
    for (const pay of paysValRes.data ?? []) {
      if (!pay.loan_id) continue;
      paidByLoanVal.set(pay.loan_id, (paidByLoanVal.get(pay.loan_id) ?? 0) + (Number(pay.value) || 0));
    }
    const saldoByLoan = new Map<string, number>();
    for (const l of loansValRes.data ?? []) {
      saldoByLoan.set(l.id, (Number(l.value) || 0) - (paidByLoanVal.get(l.id) ?? 0));
    }
    for (const d of deductions) {
      if (!d.loan_id) continue;
      const saldo = saldoByLoan.get(d.loan_id);
      if (saldo === undefined) {
        return errorResponse("Préstamo de deducción no válido", 400);
      }
      const value = Math.max(0, Number(d.value) || 0);
      if (value > saldo) {
        return errorResponse(
          `La deducción supera el saldo del préstamo (saldo: $ ${saldo.toLocaleString("es-CO")})`,
        );
      }
      saldoByLoan.set(d.loan_id, saldo - value);
    }

    let deductionsTotal = 0;
    for (const d of deductions) {
      const value = Math.max(0, Number(d.value) || 0);
      if (value <= 0) continue;
      deductionsTotal += value;
      let loanPaymentId: string | null = null;
      if (d.loan_id) {
        const { data: payment, error: paymentError } = await ctx.supabase
          .from("payroll_loan_payments")
          .insert({
            account_id: p.account_id,
            assigned_user_id: p.assigned_user_id,
            loan_id: d.loan_id,
            payment_date: p.date_to,
            value,
            description: d.description || "Descuento en liquidación",
            applied_period_id: p.id,
            created_by: ctx.userId,
          })
          .select("id")
          .single();
        if (paymentError || !payment) {
          return errorResponse(paymentError?.message || "No se pudo registrar el abono", 500);
        }
        loanPaymentId = payment.id;
      }
      const { error: dedError } = await ctx.supabase
        .from("payroll_period_deductions")
        .insert({
          account_id: p.account_id,
          period_id: p.id,
          loan_payment_id: loanPaymentId,
          description: d.description || "Deducción",
          value,
        });
      if (dedError) return errorResponse(dedError.message, 500);
    }

    const paidAmount = commission - deductionsTotal;
    const { error: updateError } = await ctx.supabase
      .from("payroll_periods")
      .update({
        status: "PAID",
        paid_amount: paidAmount,
        paid_at: new Date().toISOString(),
        paid_note: body.paid_note || "",
      })
      .eq("id", p.id);
    if (updateError) return errorResponse(updateError.message, 500);

    return NextResponse.json({ ok: true, paid_amount: paidAmount });
  } catch (err) {
    return toErrorResponse(err);
  }
}
