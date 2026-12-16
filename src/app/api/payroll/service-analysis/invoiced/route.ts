import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { errorResponse, isPayrollAdmin } from "@/lib/payroll/api";

// ============================================================
// POST /api/payroll/service-analysis/invoiced
//   { appointment_id: string, invoiced: boolean }
//
// Flag "Facturado" por CITA en el detalle de Agenda Detalle (owner
// request 2026-12-16: el control va uno a uno con la agenda, no por
// servicio). Cualquier usuario con acceso a la opción (admin+) lo
// marca/desmarca. Columna appointments.invoiced — migración 081.
// ============================================================

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const body = (await request.json().catch(() => ({}))) as {
      appointment_id?: unknown;
      invoiced?: unknown;
    };
    const appointmentId =
      typeof body.appointment_id === "string" ? body.appointment_id : "";
    if (!appointmentId) {
      return errorResponse("appointment_id requerido");
    }
    if (typeof body.invoiced !== "boolean") {
      return errorResponse("invoiced debe ser boolean");
    }

    const { data, error } = await ctx.supabase
      .from("appointments")
      .update({ invoiced: body.invoiced })
      .eq("id", appointmentId)
      .eq("account_id", ctx.accountId)
      .select("id")
      .maybeSingle();
    if (error) {
      if (error.code === "42703") {
        return errorResponse(
          "Aplica la migración 081 (appointments.invoiced) para usar este control",
          400,
        );
      }
      console.error("[POST service-analysis/invoiced]", error);
      return errorResponse(error.message, 500);
    }
    if (!data) {
      return errorResponse("Cita no encontrada", 404);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
