// /api/transactions/movements/[id]/reprocess — reprocesar un
// movimiento en revisión (spec §57). Re-runs the engine against the
// ORIGINAL message (refetched live) and updates the draft fields —
// only while the movement is not verified and has no active
// reconciliations; verified/reconciled movements are never touched
// automatically.
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { writeAudit } from "@/lib/transactions/audit";
import { supabaseAdmin } from "@/lib/transactions/admin-client";
import { fetchCredentialSecret, getEffectiveConfig } from "@/lib/transactions/config";
import { decryptSecret } from "@/lib/transactions/crypto";
import { getMessageBody } from "@/lib/transactions/graph";
import { refreshAccessToken } from "@/lib/transactions/oauth";
import { loadSnapshot } from "@/lib/transactions/sync";
import { processMessage } from "@/lib/transactions/engine/engine";
import type { DeltaMessageMeta } from "@/lib/transactions/graph";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await requireTx("operate");

    const { data: movement } = await ctx.supabase
      .from("transaction_movements")
      .select("id, message_id, verification_status, reconciled_amount, processing_status")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (!movement) return NextResponse.json({ error: "Movimiento no encontrado" }, { status: 404 });
    if (movement.verification_status === "VERIFIED" || movement.reconciled_amount > 0) {
      return NextResponse.json(
        { error: "No se reprocesa un movimiento verificado o conciliado" },
        { status: 409 },
      );
    }
    if (!movement.message_id) {
      return NextResponse.json({ error: "El movimiento no tiene mensaje origen" }, { status: 409 });
    }

    const { data: message } = await ctx.supabase
      .from("transaction_email_messages")
      .select("*")
      .eq("id", movement.message_id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (!message?.connection_id) {
      return NextResponse.json({ error: "No hay mensaje origen asociado" }, { status: 409 });
    }

    const effective = await getEffectiveConfig(ctx.supabase, ctx.accountId);
    if (!effective || !effective.integration.is_active) {
      return NextResponse.json({ error: "La integración Microsoft Graph está desactivada" }, { status: 409 });
    }
    const clientSecret = await fetchCredentialSecret(ctx.supabase, ctx.accountId, effective.integration.id);
    if (!clientSecret) {
      return NextResponse.json({ error: "Falta el Client Secret" }, { status: 409 });
    }

    // Live access token (refresh on demand).
    const admin = supabaseAdmin();
    const { data: tokenRow } = await admin
      .from("transaction_email_tokens")
      .select("*")
      .eq("connection_id", message.connection_id)
      .maybeSingle();
    if (!tokenRow) {
      return NextResponse.json({ error: "La cuenta no está autorizada" }, { status: 409 });
    }
    let accessToken = decryptSecret(tokenRow.access_token_encrypted);
    if (new Date(tokenRow.expires_at ?? 0).getTime() - Date.now() <= 120_000) {
      const fresh = await refreshAccessToken({
        tenant: effective.integration.tenant_id,
        clientId: effective.integration.client_id,
        clientSecret,
        refreshToken: decryptSecret(tokenRow.refresh_token_encrypted),
      });
      accessToken = fresh.access_token;
      await admin
        .from("transaction_email_tokens")
        .update({
          access_token_encrypted: (await import("@/lib/transactions/crypto")).encryptSecret(fresh.access_token),
          expires_at: new Date(Date.now() + fresh.expires_in * 1000).toISOString(),
        })
        .eq("connection_id", message.connection_id);
    }

    const snapshot = await loadSnapshot(admin, ctx.accountId);
    const body = await getMessageBody(accessToken, message.message_id);
    const meta: DeltaMessageMeta = {
      id: message.message_id,
      internetMessageId: message.internet_message_id,
      subject: message.subject,
      fromEmail: message.sender_email,
      fromName: message.sender_name,
      toRecipients: [],
      receivedDateTime: message.received_at,
      removed: false,
    };
    const result = processMessage(snapshot, {
      connectionId: message.connection_id,
      messageId: message.message_id,
      internetMessageId: message.internet_message_id,
      fromEmail: message.sender_email,
      fromName: message.sender_name,
      toRecipients: [],
      subject: message.subject,
      receivedAt: message.received_at,
    }, body);

    if (!result.movement) {
      // The new config still can't process it — record the new reason.
      await ctx.supabase
        .from("transaction_movements")
        .update({ review_reason: result.reason })
        .eq("id", id)
        .eq("account_id", ctx.accountId);
      return NextResponse.json({
        ok: false,
        reason: result.reason,
        detail: result.reasonDetail,
      });
    }

    const d = result.movement;
    const { error } = await ctx.supabase
      .from("transaction_movements")
      .update({
        movement_type: d.movement_type,
        amount: d.amount,
        currency: d.currency,
        txn_date: d.txn_date,
        txn_time: d.txn_time,
        payer_name: d.payer_name,
        payer_document: d.payer_document,
        origin_bank: d.origin_bank,
        origin_account_masked: d.origin_account_masked,
        reference: d.reference,
        auth_number: d.auth_number,
        description: d.description,
        bank_id: d.bank_id,
        bank_account_id: d.bank_account_id,
        processing_status: d.processing_status,
        review_reason: d.review_reason,
        template_id: result.templateId,
        template_version: result.templateVersion,
      })
      .eq("id", id)
      .eq("account_id", ctx.accountId);
    if (error) {
      console.error("[POST movements/reprocess]", error);
      return NextResponse.json({ error: "No se pudo reprocesar" }, { status: 500 });
    }

    await writeAudit(ctx, "reprocessed", "transaction_movements", id, result.reason ?? undefined);
    return NextResponse.json({ ok: true, outcome: result.outcome, reason: result.reason });
  } catch (err) {
    console.error("[POST movements/reprocess]", err);
    return toErrorResponse(err);
  }
}
