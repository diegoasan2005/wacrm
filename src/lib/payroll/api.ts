import type { SupabaseClient } from "@supabase/supabase-js";

import { FALLBACK_TIMEZONE } from "@/lib/appointments/constants";
import { addDaysToKey, wallTimeToUtc } from "@/lib/appointments/time";
import { hasMinRole, type AccountRole } from "@/lib/auth/roles";

// ============================================================
// Payroll shared helpers (Liquidaciones / Préstamos / Tarifarios)
// ============================================================

export interface PayrollContext {
  supabase: SupabaseClient;
  userId: string;
  accountId: string;
  role: AccountRole;
}

export function isPayrollAdmin(ctx: PayrollContext): boolean {
  return hasMinRole(ctx.role, "admin");
}

export async function getAccountTimezone(
  supabase: SupabaseClient,
  accountId: string,
): Promise<string> {
  const { data } = await supabase
    .from("accounts")
    .select("timezone")
    .eq("id", accountId)
    .maybeSingle();
  return data?.timezone || FALLBACK_TIMEZONE;
}

/** [inicio, fin) del rango de fechas en hora de la cuenta. */
export function rangeBounds(
  dateFrom: string,
  dateTo: string,
  tz: string,
): { start: Date; end: Date } {
  return {
    start: wallTimeToUtc(dateFrom, 0, tz),
    end: wallTimeToUtc(addDaysToKey(dateTo, 1), 0, tz),
  };
}

/** Estados de cita que SÍ liquidan (todas pasaron por CONFIRMADA). */
export const PAYABLE_STATUSES = ["CONFIRMADA", "LLEGA TARDE", "FINALIZADA"];

export interface PayrollRangeAppointment {
  id: string;
  starts_at: string;
  status: string;
  client_name: string;
  service_id: string | null;
  service_name: string | null;
}

/**
 * Citas de la especialista dentro del rango (hora de la cuenta) que
 * ya empezaron, con sus estados separados: las que liquidan
 * (CONFIRMADA/LLEGA TARDE/FINALIZADA) y las PENDIENTE pasadas que
 * solo se muestran como control.
 */
export async function getRangeAppointments(
  supabase: SupabaseClient,
  accountId: string,
  assignedUserId: string,
  dateFrom: string,
  dateTo: string,
  tz: string,
  now: Date,
): Promise<{
  counted: PayrollRangeAppointment[];
  pendingControl: PayrollRangeAppointment[];
}> {
  const { start, end } = rangeBounds(dateFrom, dateTo, tz);
  const { data, error } = await supabase
    .from("appointments")
    .select(
      "id, starts_at, status, service_id, service_name, contact:contacts(name, last_name)",
    )
    .eq("account_id", accountId)
    .eq("assigned_user_id", assignedUserId)
    .gte("starts_at", start.toISOString())
    .lt("starts_at", end.toISOString())
    .lte("starts_at", now.toISOString())
    .in("status", [...PAYABLE_STATUSES, "PENDIENTE"])
    .order("starts_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw error;
  const counted: PayrollRangeAppointment[] = [];
  const pendingControl: PayrollRangeAppointment[] = [];
  for (const a of data ?? []) {
    const contact = (
      a.contact as unknown as { name: string | null; last_name: string | null } | null
    ) ?? null;
    const row: PayrollRangeAppointment = {
      id: a.id,
      starts_at: a.starts_at,
      status: a.status,
      client_name: [contact?.name, contact?.last_name].filter(Boolean).join(" "),
      service_id: a.service_id,
      service_name: a.service_name,
    };
    if (a.status === "PENDIENTE") pendingControl.push(row);
    else counted.push(row);
  }
  return { counted, pendingControl };
}

/**
 * IDs de citas que YA tienen línea de liquidación en toda la cuenta
 * (una cita solo se liquida una vez) + total liquidado de esas líneas.
 */
export async function getLinedAppointments(
  supabase: SupabaseClient,
  accountId: string,
): Promise<{ linedIds: Set<string>; liquidatedTotal: number }> {
  const { data, error } = await supabase
    .from("payroll_period_lines")
    .select("appointment_id, value")
    .eq("account_id", accountId)
    .not("appointment_id", "is", null);
  if (error) throw error;
  const linedIds = new Set<string>();
  let liquidatedTotal = 0;
  for (const row of data ?? []) {
    linedIds.add(row.appointment_id as string);
    liquidatedTotal += Number(row.value) || 0;
  }
  return { linedIds, liquidatedTotal };
}

/**
 * Valor liquidable por servicio para una especialista:
 * override por especialista → valor general → 0 (sin configurar).
 * Dos consultas en total (batch), nunca una por servicio.
 */
export async function resolveRates(
  supabase: SupabaseClient,
  accountId: string,
  assignedUserId: string,
  serviceIds: string[],
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const ids = [...new Set(serviceIds.filter(Boolean))];
  if (ids.length === 0) return map;
  const [baseRes, overRes] = await Promise.all([
    supabase
      .from("payroll_rates")
      .select("service_id, value")
      .eq("account_id", accountId)
      .in("service_id", ids),
    supabase
      .from("payroll_rate_overrides")
      .select("service_id, value")
      .eq("account_id", accountId)
      .eq("assigned_user_id", assignedUserId)
      .in("service_id", ids),
  ]);
  (baseRes.data ?? []).forEach((r) => map.set(r.service_id, Number(r.value) || 0));
  (overRes.data ?? []).forEach((r) => map.set(r.service_id, Number(r.value) || 0));
  return map;
}

export function errorResponse(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}
