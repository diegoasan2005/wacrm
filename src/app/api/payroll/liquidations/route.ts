import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import {
  errorResponse,
  getAccountTimezone,
  getLinedAppointments,
  getRangeAppointments,
  isPayrollAdmin,
  resolveRates,
} from "@/lib/payroll/api";
import { utcToDateKey } from "@/lib/appointments/time";

const t = getT("Api");

// ============================================================
// GET  /api/payroll/liquidations — lista (admin: todas; agente:
//      solo las suyas, solo lectura) con totales agregados.
// POST /api/payroll/liquidations — crear (admin+). Incluye
//      automáticamente las citas CONFIRMADA/LLEGA TARDE/FINALIZADA
//      del rango que aún no estén liquidadas, con el valor del
//      tarifario (override → general → 0). include_carried=true
//      arrastra los sobrantes CARRIED de períodos pagados.
// ============================================================

interface PeriodRow {
  id: string;
  assigned_user_id: string;
  date_from: string;
  date_to: string;
  commission_pct: string | number;
  status: string;
  paid_amount: string | number;
  paid_at: string | null;
  paid_note: string;
}

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const admin = isPayrollAdmin(ctx);
    let query = ctx.supabase
      .from("payroll_periods")
      .select("*")
      .eq("account_id", ctx.accountId)
      .order("date_from", { ascending: false })
      .order("created_at", { ascending: false });
    if (!admin) query = query.eq("assigned_user_id", ctx.userId);
    const [periodsRes, profilesRes] = await Promise.all([
      query,
      ctx.supabase
        .from("profiles")
        .select("user_id, full_name")
        .eq("account_id", ctx.accountId),
    ]);
    if (periodsRes.error || profilesRes.error) {
      const err = periodsRes.error ?? profilesRes.error;
      console.error("[GET /api/payroll/liquidations] fetch error:", err);
      return NextResponse.json(
        { error: t("agenda.appointmentLoadFailed") },
        { status: 500 },
      );
    }
    const periods = periodsRes.data as PeriodRow[];
    const nameOf = new Map(
      (profilesRes.data ?? []).map((p) => [p.user_id, p.full_name || p.user_id.slice(0, 8)]),
    );

    const periodIds = periods.map((p) => p.id);
    const [linesRes, dedRes] = periodIds.length
      ? await Promise.all([
          ctx.supabase
            .from("payroll_period_lines")
            .select("period_id, value, surplus, settled_mode")
            .in("period_id", periodIds),
          ctx.supabase
            .from("payroll_period_deductions")
            .select("period_id, value")
            .in("period_id", periodIds),
        ])
      : [{ data: [] as never[], error: null }, { data: [] as never[], error: null }];
    if (linesRes.error || dedRes.error) {
      console.error(
        "[GET /api/payroll/liquidations] lines error:",
        linesRes.error ?? dedRes.error,
      );
      return NextResponse.json(
        { error: t("agenda.appointmentLoadFailed") },
        { status: 500 },
      );
    }

    const linesByPeriod = new Map<string, Array<{ value: number; surplus: boolean; settled_mode: string | null }>>();
    for (const l of linesRes.data ?? []) {
      const list = linesByPeriod.get(l.period_id) ?? [];
      list.push({ value: Number(l.value) || 0, surplus: !!l.surplus, settled_mode: l.settled_mode });
      linesByPeriod.set(l.period_id, list);
    }
    const dedByPeriod = new Map<string, number>();
    for (const d of dedRes.data ?? []) {
      dedByPeriod.set(d.period_id, (dedByPeriod.get(d.period_id) ?? 0) + (Number(d.value) || 0));
    }

    const rows = periods.map((p) => {
      const lines = linesByPeriod.get(p.id) ?? [];
      const servicesTotal = lines.reduce((s, l) => s + l.value, 0);
      const pct = Number(p.commission_pct) || 0;
      const commission = servicesTotal * (pct / 100);
      const deductions = dedByPeriod.get(p.id) ?? 0;
      return {
        id: p.id,
        assigned_user_id: p.assigned_user_id,
        specialist: nameOf.get(p.assigned_user_id) ?? p.assigned_user_id.slice(0, 8),
        date_from: p.date_from,
        date_to: p.date_to,
        lines_count: lines.length,
        services_total: servicesTotal,
        commission_pct: pct,
        commission,
        deductions_total: deductions,
        net_to_pay: commission - deductions,
        status: p.status,
        paid_amount: Number(p.paid_amount) || 0,
        paid_at: p.paid_at,
        paid_note: p.paid_note,
        pending_surplus: lines.filter((l) => l.surplus && !l.settled_mode).length,
      };
    });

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
      date_from?: string;
      date_to?: string;
      commission_pct?: number;
      include_carried?: boolean;
    };
    const userId = body.assigned_user_id || "";
    const dateFrom = body.date_from || "";
    const dateTo = body.date_to || "";
    const pct = Math.min(100, Math.max(0, Number(body.commission_pct ?? 50)));
    if (!userId || !dateFrom || !dateTo || dateTo < dateFrom) {
      return errorResponse("assigned_user_id, date_from y date_to (>=) requeridos");
    }
    const tz = await getAccountTimezone(ctx.supabase, ctx.accountId);
    const now = new Date();
    const { counted } = await getRangeAppointments(
      ctx.supabase,
      ctx.accountId,
      userId,
      dateFrom,
      dateTo,
      tz,
      now,
    );
    const { linedIds } = await getLinedAppointments(ctx.supabase, ctx.accountId);
    const unliquidated = counted.filter((a) => !linedIds.has(a.id));
    const rates = await resolveRates(
      ctx.supabase,
      ctx.accountId,
      userId,
      unliquidated.map((a) => a.service_id).filter(Boolean) as string[],
    );

    const { data: period, error: periodError } = await ctx.supabase
      .from("payroll_periods")
      .insert({
        account_id: ctx.accountId,
        assigned_user_id: userId,
        date_from: dateFrom,
        date_to: dateTo,
        commission_pct: pct,
        created_by: ctx.userId,
      })
      .select("id")
      .single();
    if (periodError || !period) {
      console.error("[POST /api/payroll/liquidations] create error:", periodError);
      return errorResponse(periodError?.message || t("agenda.appointmentLoadFailed"), 500);
    }

    const linesPayload = unliquidated.map((a) => ({
      account_id: ctx.accountId,
      period_id: period.id,
      line_type: "APPOINTMENT",
      appointment_id: a.id,
      line_date: utcToDateKey(a.starts_at, tz),
      starts_at: a.starts_at,
      client_name: a.client_name,
      description: a.service_name ?? "",
      // Valor priorizado: cobro registrado al confirmar → tarifario.
      tariff_value: rates.get(a.service_id ?? "") ?? 0,
      value:
        a.charged_value != null
          ? Number(a.charged_value)
          : rates.get(a.service_id ?? "") ?? 0,
    }));

    // Sobrantes CARRIED de períodos pagados de esta especialista —
    // se traen como líneas manuales para que no se pierda ningún pago.
    if (body.include_carried) {
      const { data: carried } = await ctx.supabase
        .from("payroll_period_lines")
        .select(
          "id, period_id, line_date, starts_at, client_name, description, tariff_value, value",
        )
        .eq("account_id", ctx.accountId)
        .eq("surplus", true)
        .eq("settled_mode", "CARRIED")
        .is("carried_into_period_id", null)
        .in(
          "period_id",
          (
            await ctx.supabase
              .from("payroll_periods")
              .select("id")
              .eq("account_id", ctx.accountId)
              .eq("assigned_user_id", userId)
              .eq("status", "PAID")
          ).data?.map((p) => p.id) ?? [],
        );
      for (const c of carried ?? []) {
        const { data: copied, error: copyError } = await ctx.supabase
          .from("payroll_period_lines")
          .insert({
            account_id: ctx.accountId,
            period_id: period.id,
            line_type: "MANUAL",
            carried_from_period_id: c.period_id,
            line_date: c.line_date,
            starts_at: c.starts_at,
            client_name: c.client_name,
            description: "Sobrante: " + (c.description || "servicio"),
            tariff_value: Number(c.tariff_value) || 0,
            value: Number(c.value) || 0,
          })
          .select("id")
          .single();
        if (!copyError && copied) {
          await ctx.supabase
            .from("payroll_period_lines")
            .update({ carried_into_period_id: period.id })
            .eq("id", c.id);
        }
      }
    }

    if (linesPayload.length > 0) {
      const { error: linesError } = await ctx.supabase
        .from("payroll_period_lines")
        .insert(linesPayload);
      if (linesError) {
        console.error("[POST /api/payroll/liquidations] lines error:", linesError);
        // 23505 = cita ya liquidada en otra liquidación creada en paralelo.
        return errorResponse(linesError.message, 500);
      }
    }

    return NextResponse.json({ id: period.id });
  } catch (err) {
    // Superficiar el error real (enum inválido, tabla faltante, etc.)
    // en vez del genérico "Error interno del servidor".
    if (err && typeof err === "object" && "message" in err) {
      console.error("[POST /api/payroll/liquidations] error:", err);
      return errorResponse(String((err as { message: unknown }).message), 500);
    }
    return toErrorResponse(err);
  }
}
