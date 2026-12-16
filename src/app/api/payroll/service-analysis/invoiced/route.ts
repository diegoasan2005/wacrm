import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { errorResponse, isPayrollAdmin } from "@/lib/payroll/api";

// ============================================================
// POST /api/payroll/service-analysis/invoiced
//   { service_name: string, invoiced: boolean }
//
// Flag "Facturado" por servicio de la tabla "Totales por servicio"
// de Agenda Detalle (owner request 2026-12-16: marcar/desmarcar
// cualquier usuario con acceso a la opción = admin+). Upsert por
// (account_id, service_name) — migración 080.
// ============================================================

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const body = (await request.json().catch(() => ({}))) as {
      service_name?: unknown;
      invoiced?: unknown;
    };
    const serviceName =
      typeof body.service_name === "string" ? body.service_name.trim().slice(0, 200) : "";
    if (!serviceName) {
      return errorResponse("service_name requerido");
    }
    if (typeof body.invoiced !== "boolean") {
      return errorResponse("invoiced debe ser boolean");
    }

    const { error } = await ctx.supabase
      .from("agenda_detail_service_billing")
      .upsert(
        {
          account_id: ctx.accountId,
          service_name: serviceName,
          invoiced: body.invoiced,
          updated_by: ctx.userId,
        },
        { onConflict: "account_id,service_name" },
      );
    if (error) {
      if (error.code === "42P01") {
        return errorResponse(
          "Aplica la migración 080 (agenda_detail_service_billing) para usar este control",
          400,
        );
      }
      console.error("[POST service-analysis/invoiced]", error);
      return errorResponse(error.message, 500);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
