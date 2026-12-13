import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { errorResponse, isPayrollAdmin } from "@/lib/payroll/api";

// ============================================================
// POST   /api/payroll/rates/override — excepción por especialista
//        { service_id, assigned_user_id, value }
// DELETE /api/payroll/rates/override — { service_id, assigned_user_id }
// Solo admin+/owner.
// ============================================================

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const body = (await request.json().catch(() => ({}))) as {
      service_id?: string;
      assigned_user_id?: string;
      value?: number;
    };
    const serviceId = body.service_id || "";
    const userId = body.assigned_user_id || "";
    const value = Math.max(0, Number(body.value) || 0);
    if (!serviceId || !userId) {
      return errorResponse("service_id y assigned_user_id requeridos");
    }
    const { error } = await ctx.supabase
      .from("payroll_rate_overrides")
      .upsert(
        {
          account_id: ctx.accountId,
          service_id: serviceId,
          assigned_user_id: userId,
          value,
        },
        { onConflict: "account_id,service_id,assigned_user_id" },
      );
    if (error) {
      console.error("[POST /api/payroll/rates/override] error:", error);
      return errorResponse(error.message, 500);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (!isPayrollAdmin(ctx)) {
      return errorResponse("Solo administradores", 403);
    }
    const body = (await request.json().catch(() => ({}))) as {
      service_id?: string;
      assigned_user_id?: string;
    };
    const serviceId = body.service_id || "";
    const userId = body.assigned_user_id || "";
    if (!serviceId || !userId) {
      return errorResponse("service_id y assigned_user_id requeridos");
    }
    const { error } = await ctx.supabase
      .from("payroll_rate_overrides")
      .delete()
      .eq("account_id", ctx.accountId)
      .eq("service_id", serviceId)
      .eq("assigned_user_id", userId);
    if (error) {
      console.error("[DELETE /api/payroll/rates/override] error:", error);
      return errorResponse(error.message, 500);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
