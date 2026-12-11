// ============================================================
// /api/transactions/settings — general module configuration
// (spec §14). GET creates the singleton row on first access;
// PATCH updates only the admin-editable operational parameters.
// ============================================================

import { NextResponse } from "next/server";
import { pickFields, requireTx, toErrorResponse, fieldErrorResponse } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";
import { ensureSettings, invalidateTransactionsConfigCache } from "@/lib/transactions/config";

export async function GET() {
  try {
    const ctx = await requireTx("config");
    const settings = await ensureSettings(ctx.supabase, ctx.accountId);
    if (!settings) {
      return NextResponse.json({ error: "No se pudo inicializar la configuración" }, { status: 500 });
    }
    return NextResponse.json({ settings });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requireTx("config");
    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });

    const { SCHEMA_REGISTRY } = await import("@/lib/transactions/api");
    const schema = SCHEMA_REGISTRY.get("transaction_settings")!;
    const parsed = pickFields(body, schema);
    if (Object.keys(parsed).length === 0) {
      return NextResponse.json({ error: "Nada que actualizar" }, { status: 400 });
    }
    const settings = await ensureSettings(ctx.supabase, ctx.accountId);
    if (!settings) {
      return NextResponse.json({ error: "No se pudo inicializar la configuración" }, { status: 500 });
    }
    const { data, error } = await ctx.supabase
      .from("transaction_settings")
      .update(parsed)
      .eq("account_id", ctx.accountId)
      .select("*")
      .single();
    if (error) {
      console.error("[PATCH /api/transactions/settings]", error);
      return NextResponse.json({ error: "No se pudo guardar la configuración" }, { status: 500 });
    }
    invalidateTransactionsConfigCache(ctx.accountId);
    return NextResponse.json({ settings: data });
  } catch (err) {
    return fieldErrorResponse(err);
  }
}
