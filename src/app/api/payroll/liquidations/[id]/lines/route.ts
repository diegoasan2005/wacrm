import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import {
  errorResponse,
  isPayrollAdmin,
} from "@/lib/payroll/api";

// ============================================================
// POST   /api/payroll/liquidations/[id]/lines — línea manual
//        Si el período ya está PAGADA la línea nace como sobrante
//        (el dueño decide: liquidar y pagar ya / pasar a la
//        siguiente — vía /surplus).
// PATCH  /api/payroll/liquidations/[id]/lines — { line_id, value }
//        Ajustar el valor de una línea (adicional o descuento) en
//        borrador; la tarifa original queda como referencia.
// DELETE /api/payroll/liquidations/[id]/lines?line_id= — líneas
//        manuales (borrador) o sobrantes aún sin decidir (pagada).
// ============================================================

async function loadPeriod(
  supabase: SupabaseClient,
  accountId: string,
  id: string,
): Promise<{ status: string; assigned_user_id: string } | null> {
  const { data, error } = await supabase
    .from("payroll_periods")
    .select("status, assigned_user_id")
    .eq("account_id", accountId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return (data as { status: string; assigned_user_id: string } | null) ?? null;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const period = await loadPeriod(ctx.supabase, ctx.accountId, id);
    if (!period) return errorResponse("Liquidación no encontrada", 404);
    const body = (await request.json().catch(() => ({}))) as {
      line_date?: string;
      description?: string;
      value?: number;
    };
    const value = Math.max(0, Number(body.value) || 0);
    if (!body.line_date || !value) {
      return errorResponse("line_date y value (> 0) requeridos");
    }
    const surplus = period.status !== "DRAFT";
    const { data, error } = await ctx.supabase
      .from("payroll_period_lines")
      .insert({
        account_id: ctx.accountId,
        period_id: id,
        line_type: "MANUAL",
        line_date: body.line_date,
        description: body.description || "Línea manual",
        tariff_value: value,
        value,
        surplus,
      })
      .select("id")
      .single();
    if (error) {
      console.error("[POST .../lines] error:", error);
      return errorResponse(error.message, 500);
    }
    return NextResponse.json({ id: data?.id, surplus });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const period = await loadPeriod(ctx.supabase, ctx.accountId, id);
    if (!period) return errorResponse("Liquidación no encontrada", 404);
    if (period.status !== "DRAFT") {
      return errorResponse("La liquidación está PAGADA y no se puede modificar", 400);
    }
    const body = (await request.json().catch(() => ({}))) as {
      line_id?: string;
      value?: number;
    };
    const lineId = body.line_id || "";
    const value = Math.max(0, Number(body.value) || 0);
    if (!lineId) return errorResponse("line_id requerido");
    const { error } = await ctx.supabase
      .from("payroll_period_lines")
      .update({ value })
      .eq("id", lineId)
      .eq("account_id", ctx.accountId)
      .eq("period_id", id);
    if (error) return errorResponse(error.message, 500);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const period = await loadPeriod(ctx.supabase, ctx.accountId, id);
    if (!period) return errorResponse("Liquidación no encontrada", 404);
    const lineId = new URL(request.url).searchParams.get("line_id") || "";
    if (!lineId) return errorResponse("line_id requerido");
    const { data: line, error: loadError } = await ctx.supabase
      .from("payroll_period_lines")
      .select("line_type, surplus, settled_mode")
      .eq("id", lineId)
      .eq("period_id", id)
      .maybeSingle();
    if (loadError || !line) return errorResponse("Línea no encontrada", 404);
    const deletable =
      period.status === "DRAFT"
        ? line.line_type === "MANUAL"
        : !!line.surplus && !line.settled_mode && line.line_type === "MANUAL";
    if (!deletable) {
      return errorResponse(
        "Solo se pueden quitar líneas manuales (en borrador, o sobrantes sin decidir)",
        400,
      );
    }
    const { error } = await ctx.supabase
      .from("payroll_period_lines")
      .delete()
      .eq("id", lineId);
    if (error) return errorResponse(error.message, 500);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
