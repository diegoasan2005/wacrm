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
// citas CONFIRMADA/LLEGA TARDE dentro del rango, valoradas SOLO con
// lo asignado — 1) línea de liquidación (el valor que la persona
// puso), 2) cobro registrado al confirmar, 3) 0. SIN tarifario
// (owner request 2026-12-14: "no traer información que no
// corresponde"). Devuelve filas para el detalle + agregados por
// especialista y por servicio. Solo admin+/owner.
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

    let query = ctx.supabase
      .from("appointments")
      .select(
        "id, starts_at, status, charged_value, service_id, service_name, assigned_user_id, contact:contacts(name, last_name)",
      )
      .eq("account_id", ctx.accountId)
      .lte("starts_at", now.toISOString())
      .in("status", ["CONFIRMADA", "LLEGA TARDE"])
      .order("starts_at", { ascending: false });
    if (start) query = query.gte("starts_at", start);
    if (endDate) query = query.lt("starts_at", endDate.toISOString());
    if (assignedUser) query = query.eq("assigned_user_id", assignedUser);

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

    const [apptsRes, profilesRes, pendingRes] = await Promise.all([
      query,
      ctx.supabase
        .from("profiles")
        .select("user_id, full_name")
        .eq("account_id", ctx.accountId),
      pendingQuery,
    ]);
    if (apptsRes.error || profilesRes.error) {
      const err = apptsRes.error ?? profilesRes.error;
      console.error("[GET /api/payroll/service-analysis] fetch error:", err);
      return NextResponse.json(
        { error: t("agenda.appointmentLoadFailed") },
        { status: 500 },
      );
    }

    const nameOf = new Map(
      (profilesRes.data ?? []).map((p) => [p.user_id, p.full_name || p.user_id.slice(0, 8)]),
    );

    // Valores: SOLO los asignados — sin tarifario (owner request
    // 2026-12-14: "de resto no ponemos datos, lo dejamos en cero").
    // 1) Línea de liquidación (el valor que la persona asignó al
    //    generarla), 2) cobro registrado en la cita al confirmar,
    // 3) 0.
    const appointmentIds = (apptsRes.data ?? []).map((a) => a.id);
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

    const rows = (apptsRes.data ?? []).map((a) => {
      const contact = (
        a.contact as unknown as { name: string | null; last_name: string | null } | null
      ) ?? null;
      const client = [contact?.name, contact?.last_name].filter(Boolean).join(" ");
      const charged = a.charged_value != null ? Number(a.charged_value) : null;
      const lineValue = lineValueByAppointment.get(a.id);
      const value =
        lineValue != null ? lineValue : charged != null ? charged : 0;
      return {
        id: a.id,
        starts_at: a.starts_at,
        line_date: utcToDateKey(a.starts_at, tz),
        client,
        specialist: nameOf.get(a.assigned_user_id) ?? a.assigned_user_id.slice(0, 8),
        assigned_user_id: a.assigned_user_id,
        service_name: a.service_name ?? "",
        status: a.status,
        charged_value: charged,
        value,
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
