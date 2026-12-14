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
// citas CONFIRMADA/LLEGA TARDE dentro del rango, valoradas con el
// cobro registrado al confirmar o, en su ausencia, el tarifario.
// Devuelve filas para el detalle + agregados por especialista y por
// servicio. Solo admin+/owner.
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

    const [apptsRes, profilesRes] = await Promise.all([
      query,
      ctx.supabase
        .from("profiles")
        .select("user_id, full_name")
        .eq("account_id", ctx.accountId),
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

    // Valores: cobro registrado → tarifario (override → general) → 0.
    const serviceIds = new Set<string>();
    for (const a of apptsRes.data ?? []) {
      if (a.service_id) serviceIds.add(a.service_id);
    }
    const [baseRes, overRes] = await Promise.all([
      ctx.supabase
        .from("payroll_rates")
        .select("service_id, value")
        .eq("account_id", ctx.accountId),
      ctx.supabase
        .from("payroll_rate_overrides")
        .select("service_id, assigned_user_id, value")
        .eq("account_id", ctx.accountId),
    ]);
    if (baseRes.error || overRes.error) {
      const err = baseRes.error ?? overRes.error;
      console.error("[GET /api/payroll/service-analysis] rates error:", err);
      return NextResponse.json(
        { error: t("agenda.appointmentLoadFailed") },
        { status: 500 },
      );
    }
    const baseRates = new Map<string, number>();
    for (const r of baseRes.data ?? []) {
      baseRates.set(r.service_id, Number(r.value) || 0);
    }
    const overrideRates = new Map<string, number>();
    for (const r of overRes.data ?? []) {
      overrideRates.set(`${r.service_id}|${r.assigned_user_id}`, Number(r.value) || 0);
    }
    const rateFor = (serviceId: string | null, userId: string): number => {
      if (!serviceId) return 0;
      const ov = overrideRates.get(`${serviceId}|${userId}`);
      if (ov != null) return ov;
      return baseRates.get(serviceId) ?? 0;
    };

    const rows = (apptsRes.data ?? []).map((a) => {
      const contact = (
        a.contact as unknown as { name: string | null; last_name: string | null } | null
      ) ?? null;
      const client = [contact?.name, contact?.last_name].filter(Boolean).join(" ");
      const charged = a.charged_value != null ? Number(a.charged_value) : null;
      const value = charged != null ? charged : rateFor(a.service_id, a.assigned_user_id);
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
      },
      by_specialist: specialists,
      by_service: services,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
