import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import {
  errorResponse,
  getAccountTimezone,
  getRangeAppointments,
  isPayrollAdmin,
  syncDraftPeriodLines,
} from "@/lib/payroll/api";
import { utcToDateKey } from "@/lib/appointments/time";

const t = getT("Api");

// ============================================================
// GET    /api/payroll/liquidations/[id] — detalle completo
// PATCH  /api/payroll/liquidations/[id] — { commission_pct } (borrador)
// DELETE /api/payroll/liquidations/[id] — solo borrador (libera líneas)
//
// El agente solo puede ver SU propia liquidación y en lectura.
// Admin+ gestiona.
// ============================================================

interface PeriodRow {
  id: string;
  account_id: string;
  assigned_user_id: string;
  date_from: string;
  date_to: string;
  commission_pct: string | number;
  status: string;
  paid_amount: string | number;
  paid_at: string | null;
  paid_note: string;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await getCurrentAccount();
    const admin = isPayrollAdmin(ctx);
    const { data: period, error: periodError } = await ctx.supabase
      .from("payroll_periods")
      .select("*")
      .eq("account_id", ctx.accountId)
      .eq("id", id)
      .maybeSingle();
    if (periodError) {
      console.error("[GET /api/payroll/liquidations/:id] error:", periodError);
      return NextResponse.json(
        { error: t("agenda.appointmentLoadFailed") },
        { status: 500 },
      );
    }
    if (!period) {
      return errorResponse("Liquidación no encontrada", 404);
    }
    if (!admin && period.assigned_user_id !== ctx.userId) {
      return errorResponse("Solo puedes ver tu propia liquidación", 403);
    }
    const p = period as PeriodRow;
    const tz = await getAccountTimezone(ctx.supabase, ctx.accountId);

    // Borrador "abierto": incorporar las citas nuevas del rango que
    // ocurrieron después de crear la liquidación (dueño: se sigue
    // trabajando y el servicio entra al borrador hasta finalizarlo).
    if (p.status === "DRAFT") {
      try {
        await syncDraftPeriodLines(
          ctx.supabase,
          ctx.accountId,
          { id: p.id, assigned_user_id: p.assigned_user_id, date_from: p.date_from, date_to: p.date_to },
          tz,
          new Date(),
        );
      } catch (syncError) {
        // No-fatal: el detalle se muestra con las líneas existentes.
        console.error("[GET /api/payroll/liquidations/:id] sync error:", syncError);
      }
    }

    const [linesRes, dedRes, profilesRes] = await Promise.all([
      ctx.supabase
        .from("payroll_period_lines")
        .select("*")
        .eq("period_id", id)
        .order("line_date", { ascending: true })
        .order("starts_at", { ascending: true, nullsFirst: false })
        .order("created_at", { ascending: true }),
      ctx.supabase
        .from("payroll_period_deductions")
        .select("*")
        .eq("period_id", id)
        .order("created_at", { ascending: true }),
      ctx.supabase
        .from("profiles")
        .select("user_id, full_name")
        .eq("account_id", ctx.accountId)
        .eq("user_id", p.assigned_user_id)
        .maybeSingle(),
    ]);
    if (linesRes.error || dedRes.error) {
      console.error(
        "[GET /api/payroll/liquidations/:id] lines error:",
        linesRes.error ?? dedRes.error,
      );
      return NextResponse.json(
        { error: t("agenda.appointmentLoadFailed") },
        { status: 500 },
      );
    }

    // Valor cobrado + huella de auditoría por cita (de appointments) —
    // referencia bajo el servicio en el detalle. created_at/updated_at
    // alimentan la marca violeta "creada/modificada fuera de fecha".
    const appointmentIds = (linesRes.data ?? [])
      .filter((l) => l.line_type === "APPOINTMENT" && l.appointment_id)
      .map((l) => l.appointment_id as string);
    const chargedByAppointment = new Map<string, number>();
    const auditByAppointment = new Map<
      string,
      { created_at: string | null; updated_at: string | null }
    >();
    if (appointmentIds.length > 0) {
      const { data: chargedRows, error: chargedError } = await ctx.supabase
        .from("appointments")
        .select("id, charged_value, created_at, updated_at")
        .eq("account_id", ctx.accountId)
        .in("id", appointmentIds);
      if (chargedError) {
        console.error(
          "[GET /api/payroll/liquidations/:id] charged fetch error:",
          chargedError,
        );
      } else {
        for (const c of chargedRows ?? []) {
          if (c.charged_value != null) {
            chargedByAppointment.set(c.id, Number(c.charged_value) || 0);
          }
          auditByAppointment.set(c.id, {
            created_at: c.created_at != null ? String(c.created_at) : null,
            updated_at: c.updated_at != null ? String(c.updated_at) : null,
          });
        }
      }
    }

    const lines = (linesRes.data ?? []).map((l) => ({
      id: l.id,
      line_type: l.line_type,
      line_date: l.line_date,
      starts_at: l.starts_at,
      client_name: l.client_name,
      description: l.description,
      tariff_value: Number(l.tariff_value) || 0,
      value: Number(l.value) || 0,
      charged_value:
        l.appointment_id != null
          ? (chargedByAppointment.get(l.appointment_id) ?? null)
          : null,
      appointment_created_at:
        l.appointment_id != null
          ? (auditByAppointment.get(l.appointment_id)?.created_at ?? null)
          : null,
      appointment_updated_at:
        l.appointment_id != null
          ? (auditByAppointment.get(l.appointment_id)?.updated_at ?? null)
          : null,
      surplus: !!l.surplus,
      settled_mode: l.settled_mode ?? null,
    }));

    // Citas PENDIENTE pasadas del rango: solo control, no suman.
    let pending_control: Array<{
      appointment_id: string;
      line_date: string;
      starts_at: string;
      client_name: string;
      service_name: string | null;
      created_at: string | null;
      updated_at: string | null;
    }> = [];
    if (p.status === "DRAFT") {
      const { pendingControl } = await getRangeAppointments(
        ctx.supabase,
        ctx.accountId,
        p.assigned_user_id,
        p.date_from,
        p.date_to,
        tz,
        new Date(),
      );
      const linedAppointmentIds = new Set<string>();
      const { data: appointmentLines } = await ctx.supabase
        .from("payroll_period_lines")
        .select("appointment_id")
        .eq("account_id", ctx.accountId)
        .not("appointment_id", "is", null);
      for (const row of appointmentLines ?? []) {
        linedAppointmentIds.add(row.appointment_id as string);
      }
      pending_control = pendingControl
        .filter((a) => !linedAppointmentIds.has(a.id))
        .map((a) => ({
          appointment_id: a.id,
          line_date: utcToDateKey(a.starts_at, tz),
          starts_at: a.starts_at,
          client_name: a.client_name,
          service_name: a.service_name,
          created_at: a.created_at,
          updated_at: a.updated_at,
        }));
    }

    // Deducciones disponibles: préstamos ACTIVOS de la especialista
    // con saldo > 0 (los inactivos no cuentan — historial).
    const loansRes = await ctx.supabase
      .from("payroll_loans")
      .select("id, loan_date, value, description")
      .eq("account_id", ctx.accountId)
      .eq("assigned_user_id", p.assigned_user_id)
      .eq("active", true)
      .order("loan_date", { ascending: true });
    const paymentsRes = await ctx.supabase
      .from("payroll_loan_payments")
      .select("loan_id, value")
      .eq("account_id", ctx.accountId)
      .eq("assigned_user_id", p.assigned_user_id)
      .eq("active", true);
    const paidByLoan = new Map<string, number>();
    for (const pay of paymentsRes.data ?? []) {
      if (!pay.loan_id) continue;
      paidByLoan.set(pay.loan_id, (paidByLoan.get(pay.loan_id) ?? 0) + (Number(pay.value) || 0));
    }
    const available_deductions = (loansRes.data ?? [])
      .map((l) => {
        const value = Number(l.value) || 0;
        const paid = paidByLoan.get(l.id) ?? 0;
        return { loan_id: l.id, concept: l.description || "Préstamo", value, saldo: value - paid };
      })
      .filter((l) => l.saldo > 0);

    // Sobrantes disponibles para incluir (de períodos pagados de esta
    // especialista, aún sin decidir).
    const surplusRes = await ctx.supabase
      .from("payroll_period_lines")
      .select("id, period_id, line_date, starts_at, client_name, description, value")
      .eq("account_id", ctx.accountId)
      .eq("surplus", true)
      .is("settled_mode", null)
      .is("carried_into_period_id", null)
      .in(
        "period_id",
        (
          await ctx.supabase
            .from("payroll_periods")
            .select("id")
            .eq("account_id", ctx.accountId)
            .eq("assigned_user_id", p.assigned_user_id)
            .eq("status", "PAID")
        ).data?.map((pp) => pp.id) ?? [],
      );
    const available_surplus = (surplusRes.data ?? []).map((l) => ({
      line_id: l.id,
      period_id: l.period_id,
      line_date: l.line_date,
      starts_at: l.starts_at,
      client_name: l.client_name,
      description: l.description,
      value: Number(l.value) || 0,
    }));

    const linesAgg = lines
      .filter((l) => !l.surplus || l.settled_mode === "PAID_NOW")
      .reduce((s, l) => s + l.value, 0);
    const pct = Number(p.commission_pct) || 0;
    const deductionsRows = (dedRes.data ?? []).map((d) => ({
      id: d.id,
      description: d.description,
      value: Number(d.value) || 0,
    }));
    const deductionsTotal = deductionsRows.reduce((s, d) => s + d.value, 0);

    return NextResponse.json({
      period: {
        id: p.id,
        assigned_user_id: p.assigned_user_id,
        specialist:
          (profilesRes.data as { full_name: string | null } | null)?.full_name ||
          p.assigned_user_id.slice(0, 8),
        date_from: p.date_from,
        date_to: p.date_to,
        commission_pct: pct,
        status: p.status,
        paid_amount: Number(p.paid_amount) || 0,
        paid_at: p.paid_at,
        paid_note: p.paid_note,
        services_total: linesAgg,
        commission: linesAgg * (pct / 100),
        deductions_total: deductionsTotal,
        net_to_pay: linesAgg * (pct / 100) - deductionsTotal,
      },
      lines,
      deductions: deductionsRows,
      pending_control,
      available_deductions,
      available_surplus,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const body = (await request.json().catch(() => ({}))) as { commission_pct?: number };
    const pct = Math.min(100, Math.max(0, Number(body.commission_pct ?? NaN)));
    if (!Number.isFinite(pct)) {
      return errorResponse("commission_pct requerido");
    }
    const { data: period, error } = await ctx.supabase
      .from("payroll_periods")
      .select("status")
      .eq("account_id", ctx.accountId)
      .eq("id", id)
      .maybeSingle();
    if (error || !period) {
      return errorResponse("Liquidación no encontrada", 404);
    }
    if ((period as { status: string }).status !== "DRAFT") {
      return errorResponse("La liquidación está PAGADA y no se puede modificar", 400);
    }
    const { error: updateError } = await ctx.supabase
      .from("payroll_periods")
      .update({ commission_pct: pct })
      .eq("id", id);
    if (updateError) {
      return errorResponse(updateError.message, 500);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const { data: period, error } = await ctx.supabase
      .from("payroll_periods")
      .select("status")
      .eq("account_id", ctx.accountId)
      .eq("id", id)
      .maybeSingle();
    if (error || !period) {
      return errorResponse("Liquidación no encontrada", 404);
    }
    if ((period as { status: string }).status !== "DRAFT") {
      return errorResponse("Solo se puede eliminar una liquidación en borrador", 400);
    }
    const { error: deleteError } = await ctx.supabase
      .from("payroll_periods")
      .delete()
      .eq("id", id);
    if (deleteError) {
      return errorResponse(deleteError.message, 500);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
