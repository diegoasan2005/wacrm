// ============================================================
// /api/transactions/connections — cuentas de correo conectadas
// (spec §33). Creating a row only registers the mailbox; the OAuth
// authorization happens through [id]/authorize → Microsoft →
// /api/microsoft/callback.
// ============================================================

import { NextResponse } from "next/server";
import { requireTx, toErrorResponse, fieldErrorResponse, pickFields } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";
import { getEffectiveConfig } from "@/lib/transactions/config";

export async function GET() {
  try {
    const ctx = await requireTx("config");
    const { data, error } = await ctx.supabase
      .from("transaction_email_connections")
      .select("*")
      .eq("account_id", ctx.accountId)
      .order("created_at", { ascending: true });
    if (error) {
      console.error("[GET connections]", error);
      return NextResponse.json({ error: "No se pudieron cargar las cuentas de correo" }, { status: 500 });
    }
    return NextResponse.json({ connections: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTx("config");
    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });

    const effective = await getEffectiveConfig(ctx.supabase, ctx.accountId);
    if (!effective) {
      return NextResponse.json(
        { error: "Primero configura la integración Microsoft Graph" },
        { status: 409 },
      );
    }
    if (!effective.derived.has_secret) {
      return NextResponse.json(
        { error: "Configura el Client Secret antes de conectar cuentas de correo" },
        { status: 409 },
      );
    }

    const { SCHEMA_REGISTRY } = await import("@/lib/transactions/api");
    const parsed = pickFields(body, SCHEMA_REGISTRY.get("transaction_email_connections")!);
    const { data, error } = await ctx.supabase
      .from("transaction_email_connections")
      .insert({
        ...parsed,
        account_id: ctx.accountId,
        integration_id: effective.integration.id,
        auth_status: "NOT_AUTHORIZED",
        created_by: ctx.userId,
        updated_by: ctx.userId,
      })
      .select("*")
      .single();
    if (error) {
      console.error("[POST connections]", error);
      if (error.code === "23505") {
        return NextResponse.json({ error: "Esa cuenta de correo ya está registrada" }, { status: 409 });
      }
      return NextResponse.json({ error: "No se pudo registrar la cuenta" }, { status: 500 });
    }
    return NextResponse.json({ connection: data }, { status: 201 });
  } catch (err) {
    return fieldErrorResponse(err);
  }
}
