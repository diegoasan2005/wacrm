import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import {
  errorResponse,
  getAccountTimezone,
  getLinedAppointments,
  getRangeAppointments,
  isPayrollAdmin,
  resolveRates,
} from "@/lib/payroll/api";
import { utcToDateKey } from "@/lib/appointments/time";

// ============================================================
// GET /api/payroll/coverage?assigned_user_id&date_from&date_to
//
// Vista previa al crear una liquidación: qué del rango ya está
// liquidado (de otras liquidaciones — no se duplica), qué tomaría
// esta nueva, y las citas PENDIENTE pasadas que solo son control.
// Solo admin+/owner.
// ============================================================

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const url = new URL(request.url);
    const userId = url.searchParams.get("assigned_user_id") || "";
    const dateFrom = url.searchParams.get("date_from") || "";
    const dateTo = url.searchParams.get("date_to") || "";
    if (!userId || !dateFrom || !dateTo) {
      return errorResponse("assigned_user_id, date_from y date_to requeridos");
    }
    const tz = await getAccountTimezone(ctx.supabase, ctx.accountId);
    const { counted, pendingControl } = await getRangeAppointments(
      ctx.supabase,
      ctx.accountId,
      userId,
      dateFrom,
      dateTo,
      tz,
      new Date(),
    );
    const { linedIds, liquidatedTotal } = await getLinedAppointments(
      ctx.supabase,
      ctx.accountId,
    );
    const unliquidated = counted.filter((a) => !linedIds.has(a.id));
    const rates = await resolveRates(
      ctx.supabase,
      ctx.accountId,
      userId,
      unliquidated.map((a) => a.service_id).filter(Boolean) as string[],
    );

    const mapOne = (a: (typeof counted)[number]) => ({
      appointment_id: a.id,
      line_date: utcToDateKey(a.starts_at, tz),
      starts_at: a.starts_at,
      client_name: a.client_name,
      service_name: a.service_name,
      // Valor priorizado: cobro registrado al confirmar → tarifario.
      value:
        a.charged_value != null
          ? Number(a.charged_value)
          : rates.get(a.service_id ?? "") ?? 0,
    });

    return NextResponse.json({
      counted_total: counted.length,
      unliquidated: unliquidated.map(mapOne),
      already_liquidated_total: liquidatedTotal,
      pending_control: pendingControl.map(mapOne),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
