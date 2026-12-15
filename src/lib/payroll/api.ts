import type { SupabaseClient } from "@supabase/supabase-js";

import { FALLBACK_TIMEZONE } from "@/lib/appointments/constants";
import { addDaysToKey, utcToDateKey, wallTimeToUtc } from "@/lib/appointments/time";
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

/**
 * Estados de cita que SÍ liquidan. OJO: el enum real de producción
 * NO tiene FINALIZADA (solo PENDIENTE, CONFIRMADA, LLEGA TARDE,
 * NO LLEGA, CANCELADA) — incluirla en un .in() revienta la consulta
 * con 22P02 y tumba la creación de liquidaciones.
 */
export const PAYABLE_STATUSES = ["CONFIRMADA", "LLEGA TARDE"];

export interface PayrollRangeAppointment {
  id: string;
  starts_at: string;
  status: string;
  client_name: string;
  service_id: string | null;
  service_name: string | null;
  /** Valor cobrado registrado al confirmar (prioridad sobre tarifario). */
  charged_value: number | null;
  /** Huella de auditoría — marca violeta "creada/modificada" cuando el
   *  día difiere del día del servicio. */
  created_at: string | null;
  updated_at: string | null;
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
  // charged_value requiere la migración 078; si aún no está aplicada
  // (42703 columna inexistente) se reintenta sin ella — el resto del
  // flujo usa tarifario.
  const selectWithCharged =
    "id, starts_at, status, charged_value, created_at, updated_at, service_id, service_name, contact:contacts(name, last_name)";
  const selectWithoutCharged =
    "id, starts_at, status, created_at, updated_at, service_id, service_name, contact:contacts(name, last_name)";
  let data: Array<Record<string, unknown>> | null = null;
  let error: { code?: string; message: string } | null = null;
  const resCharged = await supabase
    .from("appointments")
    .select(selectWithCharged)
    .eq("account_id", accountId)
    .eq("assigned_user_id", assignedUserId)
    .gte("starts_at", start.toISOString())
    .lt("starts_at", end.toISOString())
    .lte("starts_at", now.toISOString())
    .in("status", [...PAYABLE_STATUSES, "PENDIENTE"])
    .order("starts_at", { ascending: true })
    .order("id", { ascending: true });
  if (resCharged.error && resCharged.error.code === "42703") {
    const resPlain = await supabase
      .from("appointments")
      .select(selectWithoutCharged)
      .eq("account_id", accountId)
      .eq("assigned_user_id", assignedUserId)
      .gte("starts_at", start.toISOString())
      .lt("starts_at", end.toISOString())
      .lte("starts_at", now.toISOString())
      .in("status", [...PAYABLE_STATUSES, "PENDIENTE"])
      .order("starts_at", { ascending: true })
      .order("id", { ascending: true });
    data = resPlain.data as Array<Record<string, unknown>> | null;
    error = resPlain.error
      ? { code: resPlain.error.code, message: resPlain.error.message }
      : null;
  } else {
    data = resCharged.data as Array<Record<string, unknown>> | null;
    error = resCharged.error
      ? { code: resCharged.error.code, message: resCharged.error.message }
      : null;
  }
  if (error) throw new Error(error.message);
  const counted: PayrollRangeAppointment[] = [];
  const pendingControl: PayrollRangeAppointment[] = [];
  for (const a of data ?? []) {
    const contact = (
      a.contact as unknown as { name: string | null; last_name: string | null } | null
    ) ?? null;
    const row: PayrollRangeAppointment = {
      id: String(a.id),
      starts_at: String(a.starts_at),
      status: String(a.status),
      client_name: [contact?.name, contact?.last_name].filter(Boolean).join(" "),
      service_id: a.service_id != null ? String(a.service_id) : null,
      service_name: a.service_name != null ? String(a.service_name) : null,
      charged_value: a.charged_value != null ? Number(a.charged_value) : null,
      created_at: a.created_at != null ? String(a.created_at) : null,
      updated_at: a.updated_at != null ? String(a.updated_at) : null,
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

/**
 * Sincroniza un período en BORRADOR ("organizar lo que corresponda"):
 * AGREGA las citas que cuenten y aún no estén liquidadas; RETIRA las
 * líneas cuya cita dejó de contar (CANCELADA / NO LLEGA / eliminada).
 * Devuelve cuántas líneas cambió (altas + bajas). Tolera la carrera
 * 23505 (otra liquidación las liquido primero).
 */
export async function syncDraftPeriodLines(
  supabase: SupabaseClient,
  accountId: string,
  period: { id: string; assigned_user_id: string; date_from: string; date_to: string },
  tz: string,
  now: Date,
): Promise<number> {
  const { counted } = await getRangeAppointments(
    supabase,
    accountId,
    period.assigned_user_id,
    period.date_from,
    period.date_to,
    tz,
    now,
  );

  // Bajas: líneas de cita de ESTE período cuya cita dejó de contar
  // (CANCELADA / NO LLEGA) o que fue eliminada — el borrador se
  // reorganiza solo.
  const { data: periodLines, error: linesError } = await supabase
    .from("payroll_period_lines")
    .select("id, appointment_id")
    .eq("period_id", period.id)
    .eq("line_type", "APPOINTMENT");
  if (linesError) throw new Error(linesError.message);
  const linedAppointmentIds = (periodLines ?? [])
    .map((l) => l.appointment_id as string)
    .filter(Boolean);
  let removalCount = 0;
  if (linedAppointmentIds.length > 0) {
    const { data: apptRows, error: apptError } = await supabase
      .from("appointments")
      .select("id, status")
      .eq("account_id", accountId)
      .in("id", linedAppointmentIds);
    if (apptError) throw new Error(apptError.message);
    const statusById = new Map<string, string>();
    for (const a of apptRows ?? []) statusById.set(a.id, a.status);
    const lineByAppointment = new Map<string, string>();
    for (const l of periodLines ?? []) {
      if (l.appointment_id) lineByAppointment.set(l.appointment_id, l.id);
    }
    const removalLineIds = linedAppointmentIds
      .filter((id) => {
        const st = statusById.get(id);
        return st == null || !PAYABLE_STATUSES.includes(st);
      })
      .map((id) => lineByAppointment.get(id))
      .filter((x): x is string => !!x);
    if (removalLineIds.length > 0) {
      const { error } = await supabase
        .from("payroll_period_lines")
        .delete()
        .in("id", removalLineIds);
      if (error) throw new Error(error.message);
      removalCount = removalLineIds.length;
    }
  }

  // Altas: citas que cuentan y aún no tienen línea.
  const { linedIds } = await getLinedAppointments(supabase, accountId);
  const missing = counted.filter((a) => !linedIds.has(a.id));
  if (missing.length === 0) return removalCount;
  const rates = await resolveRates(
    supabase,
    accountId,
    period.assigned_user_id,
    missing.map((a) => a.service_id).filter(Boolean) as string[],
  );
  const payload = missing.map((a) => ({
    account_id: accountId,
    period_id: period.id,
    line_type: "APPOINTMENT",
    appointment_id: a.id,
    line_date: utcToDateKey(a.starts_at, tz),
    starts_at: a.starts_at,
    client_name: a.client_name,
    description: a.service_name ?? "",
    tariff_value: rates.get(a.service_id ?? "") ?? 0,
    value: rates.get(a.service_id ?? "") ?? 0,
  }));
  const { error } = await supabase.from("payroll_period_lines").insert(payload);
  if (error && error.code !== "23505") throw error;
  return removalCount + payload.length;
}
