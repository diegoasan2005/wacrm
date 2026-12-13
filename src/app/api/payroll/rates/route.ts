import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import { errorResponse, isPayrollAdmin } from "@/lib/payroll/api";

const t = getT("Api");

// ============================================================
// GET  /api/payroll/rates — tarifario sobre los servicios existentes
// PUT  /api/payroll/rates — { service_id, value } upsert (0 = sin
//      configurar, la cita liquidará $ 0)
// Solo admin+/owner — opción de menú sensible ("Tarifarios").
// ============================================================

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const [svcRes, ratesRes, overRes, profilesRes] = await Promise.all([
      ctx.supabase
        .from("appointment_services")
        .select("id, name")
        .eq("account_id", ctx.accountId)
        .eq("is_active", true)
        .order("name", { ascending: true }),
      ctx.supabase
        .from("payroll_rates")
        .select("service_id, value")
        .eq("account_id", ctx.accountId),
      ctx.supabase
        .from("payroll_rate_overrides")
        .select("service_id, assigned_user_id, value")
        .eq("account_id", ctx.accountId),
      ctx.supabase
        .from("profiles")
        .select("user_id, full_name, show_in_agenda")
        .eq("account_id", ctx.accountId)
        // Solo especialistas "Visible en agenda" (migration 048) —
        // mismo criterio de las columnas de la Agenda; NULL = visible.
        .or("show_in_agenda.eq.true,show_in_agenda.is.null")
        .order("full_name", { ascending: true }),
    ]);
    const svcError = svcRes.error || ratesRes.error || overRes.error || profilesRes.error;
    if (svcError) {
      console.error("[GET /api/payroll/rates] fetch error:", svcError);
      return NextResponse.json(
        { error: t("agenda.appointmentLoadFailed") },
        { status: 500 },
      );
    }

    const baseByService = new Map(
      (ratesRes.data ?? []).map((r) => [r.service_id, Number(r.value) || 0]),
    );
    const members = (profilesRes.data ?? []).map((p) => ({
      user_id: p.user_id,
      name: p.full_name || p.user_id.slice(0, 8),
    }));
    const nameOf = new Map(members.map((m) => [m.user_id, m.name]));

    const overridesByService = new Map<string, Array<{ assigned_user_id: string; name: string; value: number }>>();
    for (const o of overRes.data ?? []) {
      const list = overridesByService.get(o.service_id) ?? [];
      list.push({
        assigned_user_id: o.assigned_user_id,
        name: nameOf.get(o.assigned_user_id) ?? o.assigned_user_id.slice(0, 8),
        value: Number(o.value) || 0,
      });
      overridesByService.set(o.service_id, list);
    }

    const services = (svcRes.data ?? []).map((s) => ({
      service_id: s.id,
      name: s.name,
      value: baseByService.get(s.id) ?? 0,
      configured: baseByService.has(s.id) && (baseByService.get(s.id) ?? 0) > 0,
      overrides: overridesByService.get(s.id) ?? [],
    }));

    return NextResponse.json({ services, members });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const body = (await request.json().catch(() => ({}))) as {
      service_id?: string;
      value?: number;
    };
    const serviceId = body.service_id || "";
    const value = Math.max(0, Number(body.value) || 0);
    if (!serviceId) {
      return errorResponse("service_id requerido");
    }
    const { error } = await ctx.supabase
      .from("payroll_rates")
      .upsert(
        { account_id: ctx.accountId, service_id: serviceId, value },
        { onConflict: "account_id,service_id" },
      );
    if (error) {
      console.error("[PUT /api/payroll/rates] upsert error:", error);
      return errorResponse(error.message, 500);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
