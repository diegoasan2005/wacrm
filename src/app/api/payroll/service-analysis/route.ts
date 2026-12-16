import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { errorResponse, getAccountTimezone, isPayrollAdmin } from "@/lib/payroll/api";
import { utcToDateKey } from "@/lib/appointments/time";

const t = getT("Api");

// ============================================================
// GET /api/payroll/service-analysis
//      ?date_from&date_to&assigned_user_id?
//
// Análisis financiero de servicios (opción "Agenda Detalle"):
// citas CONFIRMADA/LLEGA TARDE dentro del rango, valoradas con la
// prioridad del owner (2026-12-16): 1) cobro registrado al confirmar
// (charged_value), 2) línea de liquidación (el valor de la línea — si
// el encargado lo ajustó es el suyo; el auto por defecto es el de
// tarifa igualmente), 3) tarifa (override especialista → tarifa base)
// SOLO cuando no existe ni cobrado ni liquidación — el valor base de
// la tarifa nunca se antepone a un valor real. Devuelve filas para el
// detalle + agregados por especialista y por servicio. Solo admin+/owner.
// ============================================================

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const url = new URL(request.url);
    const dateFrom = url.searchParams.get("date_from") || "";
    const dateTo = url.searchParams.get("date_to") || "";
    const assignedUser = url.searchParams.get("assigned_user_id") || "";
    // Fechas OPCIONALES: sin rango se analiza todo el historial.
    if ((dateFrom && !/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) || (dateTo && !/^\d{4}-\d{2}-\d{2}$/.test(dateTo))) {
      return errorResponse("date_from y date_to deben ser YYYY-MM-DD");
    }
    if (dateFrom && dateTo && dateTo < dateFrom) {
      return errorResponse("date_to debe ser >= date_from");
    }
    const tz = await getAccountTimezone(ctx.supabase, ctx.accountId);
    const start = dateFrom ? `${dateFrom}T05:00:00.000Z` : null;
    const endDate = dateTo ? new Date(`${dateTo}T05:00:00.000Z`) : null;
    // Fin exclusivo: sumar 1 día al date_to.
    if (endDate) endDate.setUTCDate(endDate.getUTCDate() + 1);
    const now = new Date();

    // invoiced requiere la migración 081; si aún no está aplicada
    // (42703) se reintenta sin la columna.
    const selectWithInvoiced =
      "id, starts_at, status, charged_value, invoiced, service_id, service_name, assigned_user_id, contact:contacts(name, last_name)";
    const selectWithoutInvoiced =
      "id, starts_at, status, charged_value, service_id, service_name, assigned_user_id, contact:contacts(name, last_name)";
    const runQuery = async (
      select: string,
    ): Promise<{
      data: Array<Record<string, unknown>> | null;
      error: { code?: string; message: string } | null;
    }> => {
      let q = ctx.supabase.from("appointments").select(select);
      q = q.eq("account_id", ctx.accountId);
      q = q.lte("starts_at", now.toISOString());
      q = q.in("status", ["CONFIRMADA", "LLEGA TARDE"]);
      q = q.order("starts_at", { ascending: false });
      if (start) q = q.gte("starts_at", start);
      if (endDate) q = q.lt("starts_at", endDate.toISOString());
      if (assignedUser) q = q.eq("assigned_user_id", assignedUser);
      const res = await q;
      return {
        data: res.data as Array<Record<string, unknown>> | null,
        error: res.error ? { code: res.error.code, message: res.error.message } : null,
      };
    };

    let apptsData = await runQuery(selectWithInvoiced);
    if (apptsData.error?.code === "42703") {
      apptsData = await runQuery(selectWithoutInvoiced);
    }

    // Pendientes del rango: citas PENDIENTE ya iniciadas — control de
    // las que la responsable debe confirmar (no suman pago). Respeta
    // el filtro de especialista.
    let pendingQuery = ctx.supabase
      .from("appointments")
      .select("id", { count: "exact", head: true })
      .eq("account_id", ctx.accountId)
      .gte("starts_at", start)
      .lt("starts_at", endDate ? endDate.toISOString() : now.toISOString())
      .lte("starts_at", now.toISOString())
      .eq("status", "PENDIENTE");
    if (assignedUser) pendingQuery = pendingQuery.eq("assigned_user_id", assignedUser);

    const [profilesRes, pendingRes] = await Promise.all([
      ctx.supabase
        .from("profiles")
        .select("user_id, full_name")
        .eq("account_id", ctx.accountId),
      pendingQuery,
    ]);
    if (apptsData.error || profilesRes.error) {
      const err = apptsData.error ?? profilesRes.error;
      console.error("[GET /api/payroll/service-analysis] fetch error:", err);
      return NextResponse.json(
        { error: t("agenda.appointmentLoadFailed") },
        { status: 500 },
      );
    }

    const nameOf = new Map(
      (profilesRes.data ?? []).map((p) => [p.user_id, p.full_name || p.user_id.slice(0, 8)]),
    );

    // Valores con la prioridad del owner (2026-12-16): 1) cobro
    // registrado en la cita al confirmar, 2) línea de liquidación,
    // 3) tarifa como ÚLTIMO recurso (override → base → 0) solo para
    // citas sin cobrado ni línea — nunca se antepone a un valor real.
    const appointmentIds = (apptsData.data ?? []).map((a) => String(a.id));
    const lineValueByAppointment = new Map<string, number>();
    if (appointmentIds.length > 0) {
      const { data: lineRows, error: lineError } = await ctx.supabase
        .from("payroll_period_lines")
        .select("appointment_id, value")
        .eq("account_id", ctx.accountId)
        .in("appointment_id", appointmentIds);
      if (lineError) {
        console.error("[GET /api/payroll/service-analysis] lines error:", lineError);
        return NextResponse.json({ error: lineError.message }, { status: 500 });
      }
      for (const l of lineRows ?? []) {
        if (l.appointment_id) {
          lineValueByAppointment.set(
            l.appointment_id,
            Number(l.value) || 0,
          );
        }
      }
    }

    // Tarifa de respaldo (batch: base + overrides de los especialistas
    // con citas en el caso) solo para las que no tienen ninguna de las
    // dos fuentes reales.
    const fallbackAppointments = (apptsData.data ?? []).filter((a) => {
      const charged = a.charged_value != null ? Number(a.charged_value) : null;
      return !(charged != null && charged > 0) && !lineValueByAppointment.has(String(a.id));
    });
    const baseByService = new Map<string, number>();
    const overrideByPair = new Map<string, number>();
    if (fallbackAppointments.length > 0) {
      const serviceIds = [
        ...new Set(fallbackAppointments.map((a) => String(a.service_id)).filter(Boolean)),
      ];
      const specialistIds = [
        ...new Set(fallbackAppointments.map((a) => String(a.assigned_user_id))),
      ];
      if (serviceIds.length > 0) {
        const [baseRes, overRes] = await Promise.all([
          ctx.supabase
            .from("payroll_rates")
            .select("service_id, value")
            .eq("account_id", ctx.accountId)
            .in("service_id", serviceIds),
          ctx.supabase
            .from("payroll_rate_overrides")
            .select("assigned_user_id, service_id, value")
            .eq("account_id", ctx.accountId)
            .in("assigned_user_id", specialistIds)
            .in("service_id", serviceIds),
        ]);
        if (baseRes.error || overRes.error) {
          const err = baseRes.error ?? overRes.error;
          console.error("[GET /api/payroll/service-analysis] rates error:", err);
          return NextResponse.json({ error: err?.message ?? "rates" }, { status: 500 });
        }
        for (const r of baseRes.data ?? []) {
          baseByService.set(r.service_id, Number(r.value) || 0);
        }
        for (const r of overRes.data ?? []) {
          overrideByPair.set(`${r.assigned_user_id}:${r.service_id}`, Number(r.value) || 0);
        }
      }
    }

    // Flag "Facturado" por CITA (owner request 2026-12-16: el control
    // va en el detalle, uno a uno con la agenda). Columna
    // appointments.invoiced (migración 081); si 081 no está aplicada
    // el fallback 42703 arriba la deja undefined → false.
    const rows = (apptsData.data ?? []).map((a) => {
      const contact = (
        a.contact as unknown as { name: string | null; last_name: string | null } | null
      ) ?? null;
      const client = [contact?.name, contact?.last_name].filter(Boolean).join(" ");
      const charged = a.charged_value != null ? Number(a.charged_value) : null;
      const lineValue = lineValueByAppointment.get(String(a.id));
      const id = String(a.id);
      const startsAt = String(a.starts_at);
      const assignedUserId = String(a.assigned_user_id);
      const serviceId = a.service_id != null ? String(a.service_id) : null;
      const value =
        charged != null && charged > 0
          ? charged
          : lineValue != null
            ? lineValue
            : overrideByPair.get(`${assignedUserId}:${serviceId}`) ??
              baseByService.get(serviceId ?? "") ??
              0;
      return {
        id,
        starts_at: startsAt,
        line_date: utcToDateKey(startsAt, tz),
        client,
        specialist: nameOf.get(assignedUserId) ?? assignedUserId.slice(0, 8),
        assigned_user_id: assignedUserId,
        service_name: a.service_name != null ? String(a.service_name) : "",
        status: String(a.status),
        charged_value: charged,
        value,
        invoiced: !!a.invoiced,
      };
    });

    const general = rows.reduce((s, r) => s + r.value, 0);
    const bySpecialist = new Map<string, { name: string; count: number; total: number }>();
    const byService = new Map<string, { count: number; total: number }>();
    for (const r of rows) {
      const sp = bySpecialist.get(r.assigned_user_id) ?? {
        name: r.specialist,
        count: 0,
        total: 0,
      };
      sp.count += 1;
      sp.total += r.value;
      bySpecialist.set(r.assigned_user_id, sp);

      const svcKey = r.service_name || "—";
      const sv = byService.get(svcKey) ?? { count: 0, total: 0 };
      sv.count += 1;
      sv.total += r.value;
      byService.set(svcKey, sv);
    }

    const specialists = [...bySpecialist.entries()]
      .map(([user_id, v]) => ({ user_id, name: v.name, count: v.count, total: v.total }))
      .sort((a, b) => b.total - a.total);
    const services = [...byService.entries()]
      .map(([name, v]) => ({ name, count: v.count, total: v.total }))
      .sort((a, b) => b.total - a.total);
    const clientNames = new Set(rows.map((r) => r.client).filter(Boolean));

    return NextResponse.json({
      rows,
      totals: {
        general,
        count: rows.length,
        clients: clientNames.size,
        specialists: specialists.length,
        pending: pendingRes.count ?? 0,
      },
      by_specialist: specialists,
      by_service: services,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
