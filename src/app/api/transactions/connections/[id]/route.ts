// ============================================================
// /api/transactions/connections/[id] — edit / disconnect / delete.
// Disconnect (§37): tokens removed securely, sync stops, config
// and historical movements are preserved.
// ============================================================

import { NextResponse } from "next/server";
import { requireTx, toErrorResponse, fieldErrorResponse, pickFields } from "@/lib/transactions/api";
import { supabaseAdmin } from "@/lib/transactions/admin-client";
import "@/lib/transactions/schemas";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await requireTx("config");
    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });

    // Explicit disconnect: wipe tokens (secure deletion) + stop.
    if ((body as { action?: string }).action === "disconnect") {
      const admin = supabaseAdmin();
      await admin.from("transaction_email_tokens").delete().eq("connection_id", id);
      const { error } = await ctx.supabase
        .from("transaction_email_connections")
        .update({
          auth_status: "DISCONNECTED",
          delta_link: null,
          auto_sync: false,
          next_sync_at: null,
          updated_by: ctx.userId,
        })
        .eq("id", id)
        .eq("account_id", ctx.accountId);
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }

    // Reset the Delta cursor: the next sync re-enumerates the WHOLE
    // folder (already-registered messages skip as duplicates). Used
    // after moving "Procesar desde" backwards to import older mail.
    if ((body as { action?: string }).action === "reset_cursor") {
      const { error } = await ctx.supabase
        .from("transaction_email_connections")
        .update({ delta_link: null, updated_by: ctx.userId })
        .eq("id", id)
        .eq("account_id", ctx.accountId);
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }

    const { SCHEMA_REGISTRY } = await import("@/lib/transactions/api");
    const schema = SCHEMA_REGISTRY.get("transaction_email_connections")!;
    const parsed = pickFields(body, schema);
    delete parsed.email; // the mailbox identity is immutable
    delete parsed.provider;
    if (Object.keys(parsed).length === 0) {
      return NextResponse.json({ error: "Nada que actualizar" }, { status: 400 });
    }

    // Folder change → reset the delta cursor for the NEW folder
    // (spec §48: per connection+folder cursor).
    if ("folder_id" in parsed) {
      const { data: current } = await ctx.supabase
        .from("transaction_email_connections")
        .select("folder_id, delta_link")
        .eq("id", id)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (current?.folder_id !== parsed.folder_id) {
        (parsed as Record<string, unknown>).delta_link = null;
      }
    }

    const { data, error } = await ctx.supabase
      .from("transaction_email_connections")
      .update({ ...parsed, updated_by: ctx.userId })
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .select("*")
      .single();
    if (error) {
      console.error("[PATCH connection]", error);
      return NextResponse.json({ error: "No se pudo actualizar la cuenta" }, { status: 500 });
    }
    return NextResponse.json({ connection: data });
  } catch (err) {
    return fieldErrorResponse(err);
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await requireTx("config");
    // Tokens cascade-delete with the row; movements keep history via
    // ON DELETE SET NULL (spec §37: never destroy financial history).
    const { error } = await ctx.supabase
      .from("transaction_email_connections")
      .delete()
      .eq("id", id)
      .eq("account_id", ctx.accountId);
    if (error) {
      console.error("[DELETE connection]", error);
      return NextResponse.json({ error: "No se pudo eliminar la cuenta" }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
