import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { errorResponse, isPayrollAdmin } from "@/lib/payroll/api";

// ============================================================
// POST /api/payroll/liquidations/[id]/surplus
// { line_id, action: "PAY_NOW" | "CARRIED", target_period_id? }
//
// Decide el destino de un sobrante (línea agregada a una
// liquidación ya PAGADA):
//   PAY_NOW — liquidado y pagado ahí mismo.
//   CARRIED — queda marcado para la siguiente liquidación; con
//   target_period_id (borrador de la misma especialista) se copia
//   allá y el original queda ligado.
// ============================================================

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const body = (await request.json().catch(() => ({}))) as {
      line_id?: string;
      action?: string;
      target_period_id?: string;
    };
    const lineId = body.line_id || "";
    const action = body.action || "";
    if (!lineId || (action !== "PAY_NOW" && action !== "CARRIED")) {
      return errorResponse("line_id y action (PAY_NOW | CARRIED) requeridos");
    }

    const { data: line, error: lineError } = await ctx.supabase
      .from("payroll_period_lines")
      .select("id, period_id, account_id, line_type, line_date, starts_at, client_name, description, tariff_value, value, surplus, settled_mode, carried_into_period_id")
      .eq("id", lineId)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (lineError || !line) {
      return errorResponse("Línea no encontrada", 404);
    }
    const src = line as {
      id: string;
      period_id: string;
      account_id: string;
      line_type: string;
      line_date: string;
      starts_at: string | null;
      client_name: string;
      description: string;
      tariff_value: number;
      value: number;
      surplus: boolean;
      settled_mode: string | null;
      carried_into_period_id: string | null;
    };
    if (!src.surplus || src.settled_mode) {
      return errorResponse("Esa línea no es un sobrante pendiente de decisión", 400);
    }

    if (action === "PAY_NOW") {
      const { error } = await ctx.supabase
        .from("payroll_period_lines")
        .update({ settled_mode: "PAID_NOW", settled_at: new Date().toISOString() })
        .eq("id", lineId);
      if (error) return errorResponse(error.message, 500);
      return NextResponse.json({ ok: true, settled_mode: "PAID_NOW" });
    }

    // CARRIED — opcionalmente se copia a la liquidación destino
    // (borrador, misma especialista).
    let targetId: string | null = null;
    if (body.target_period_id) {
      const { data: target, error: targetError } = await ctx.supabase
        .from("payroll_periods")
        .select("id, assigned_user_id, status")
        .eq("account_id", ctx.accountId)
        .eq("id", body.target_period_id)
        .maybeSingle();
      if (targetError || !target) {
        return errorResponse("Liquidación destino no encontrada", 404);
      }
      const tgt = target as { id: string; assigned_user_id: string; status: string };
      const { data: sourcePeriod } = await ctx.supabase
        .from("payroll_periods")
        .select("assigned_user_id")
        .eq("id", src.period_id)
        .maybeSingle();
      if (!sourcePeriod || (sourcePeriod as { assigned_user_id: string }).assigned_user_id !== tgt.assigned_user_id) {
        return errorResponse("La liquidación destino debe ser de la misma especialista", 400);
      }
      if (tgt.status !== "DRAFT") {
        return errorResponse("La liquidación destino debe estar en borrador", 400);
      }
      const { error: copyError } = await ctx.supabase
        .from("payroll_period_lines")
        .insert({
          account_id: ctx.accountId,
          period_id: tgt.id,
          line_type: "MANUAL",
          carried_from_period_id: src.period_id,
          line_date: src.line_date,
          starts_at: src.starts_at,
          client_name: src.client_name,
          description: "Sobrante: " + (src.description || "servicio"),
          tariff_value: Number(src.tariff_value) || 0,
          value: Number(src.value) || 0,
        });
      if (copyError) return errorResponse(copyError.message, 500);
      targetId = tgt.id;
    }
    const { error } = await ctx.supabase
      .from("payroll_period_lines")
      .update({
        settled_mode: "CARRIED",
        settled_at: new Date().toISOString(),
        carried_into_period_id: targetId,
      })
      .eq("id", lineId);
    if (error) return errorResponse(error.message, 500);
    return NextResponse.json({ ok: true, settled_mode: "CARRIED" });
  } catch (err) {
    return toErrorResponse(err);
  }
}
