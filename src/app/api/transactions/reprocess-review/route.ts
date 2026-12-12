// ============================================================
// /api/transactions/reprocess-review — bulk reprocess of messages
// stuck in REVIEW_REQUIRED (spec §57). Runs the real engine over
// each stored message (body refetched LIVE from Graph), registers
// the movements that now pass, and updates the message rows.
// Admin+; audited; idempotent (23505 → duplicate).
// ============================================================

import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { writeAudit } from "@/lib/transactions/audit";
import { supabaseAdmin } from "@/lib/transactions/admin-client";
import { fetchCredentialSecret, getEffectiveConfig } from "@/lib/transactions/config";
import { decryptSecret, encryptSecret } from "@/lib/transactions/crypto";
import { getMessageBody, GraphError } from "@/lib/transactions/graph";
import { refreshAccessToken } from "@/lib/transactions/oauth";
import { loadSnapshot, notifyAdmins } from "@/lib/transactions/sync";
import { processMessage } from "@/lib/transactions/engine/engine";

export async function POST(request: Request) {
  try {
    const ctx = await requireTx("operate");
    const body = (await request.json().catch(() => ({}))) as { connection_id?: string };

    const effective = await getEffectiveConfig(ctx.supabase, ctx.accountId);
    if (!effective || !effective.integration.is_active) {
      return NextResponse.json({ error: "La integración Microsoft Graph está desactivada" }, { status: 409 });
    }
    const clientSecret = await fetchCredentialSecret(ctx.supabase, ctx.accountId, effective.integration.id);
    if (!clientSecret) {
      return NextResponse.json({ error: "Falta el Client Secret de la integración" }, { status: 409 });
    }

    const admin = supabaseAdmin();
    const snapshot = await loadSnapshot(admin, ctx.accountId);

    // Messages to recover: stuck in review, plus rows wrongly marked
    // DUPLICATE/IGNORED by earlier rule versions — each one is only
    // registered if it has NO movement yet (message_id check below),
    // so already-registered payments are never duplicated.
    let query = admin
      .from("transaction_email_messages")
      .select("*")
      .eq("account_id", ctx.accountId)
      .in("result", ["REVIEW_REQUIRED", "DUPLICATE", "IGNORED"])
      .not("connection_id", "is", null)
      .order("created_at", { ascending: true })
      .limit(200);
    if (body.connection_id) query = query.eq("connection_id", body.connection_id);
    const { data: messages, error: msgErr } = await query;
    if (msgErr) throw msgErr;
    if (!messages || messages.length === 0) {
      return NextResponse.json({ ok: true, created: 0, still_review: 0, duplicates: 0, errors: 0, scanned: 0 });
    }

    // Filter out messages that ALREADY have a registered movement.
    const messageIds = messages.map((m) => m.id as string);
    const { data: withMovement } = await admin
      .from("transaction_movements")
      .select("message_id")
      .eq("account_id", ctx.accountId)
      .in("message_id", messageIds);
    const alreadyRegistered = new Set((withMovement ?? []).map((r) => r.message_id as string));
    const pending = messages.filter((m) => !alreadyRegistered.has(m.id as string));

    if (pending.length === 0) {
      return NextResponse.json({
        ok: true,
        scanned: messages.length,
        created: 0,
        still_review: 0,
        duplicates: 0,
        errors: 0,
        note: "todos los mensajes ya tienen su movimiento registrado",
      });
    }

    // One fresh access token per connection (refresh on demand).
    const tokens = new Map<string, string>();
    const getToken = async (connectionId: string): Promise<string | null> => {
      const cached = tokens.get(connectionId);
      if (cached) return cached;
      const { data: tokenRow } = await admin
        .from("transaction_email_tokens")
        .select("*")
        .eq("connection_id", connectionId)
        .maybeSingle();
      if (!tokenRow?.access_token_encrypted) return null;
      let accessToken = decryptSecret(tokenRow.access_token_encrypted);
      if (new Date(tokenRow.expires_at ?? 0).getTime() - Date.now() <= 120_000) {
        if (!tokenRow.refresh_token_encrypted) return null;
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
            access_token_encrypted: encryptSecret(fresh.access_token),
            expires_at: new Date(Date.now() + fresh.expires_in * 1000).toISOString(),
          })
          .eq("connection_id", connectionId);
      }
      tokens.set(connectionId, accessToken);
      return accessToken;
    };

    let created = 0;
    let stillReview = 0;
    let duplicates = 0;
    let errors = 0;
    const failureDetails: Array<{ message: string; error: string }> = [];

    for (const message of pending) {
      try {
        const accessToken = await getToken(message.connection_id as string);
        if (!accessToken) {
          errors++;
          failureDetails.push({ message: message.internet_message_id, error: "sin autorización vigente" });
          continue;
        }
        const bodyContent = await getMessageBody(accessToken, message.message_id);
        const result = processMessage(
          snapshot,
          {
            connectionId: message.connection_id as string,
            messageId: message.message_id,
            internetMessageId: message.internet_message_id,
            fromEmail: message.sender_email,
            fromName: message.sender_name,
            toRecipients: [],
            subject: message.subject,
            receivedAt: message.received_at,
          },
          bodyContent,
        );

        if (!result.movement) {
          stillReview++;
          await admin
            .from("transaction_email_messages")
            .update({ reason: result.reason, extracted: result.extracted })
            .eq("id", message.id);
          continue;
        }

        const d = result.movement;
        // Display snapshots resolved from the current master data.
        const relAccount = snapshot.bankAccounts.find((a) => a.id === d.bank_account_id);
        const bankName = relAccount
          ? snapshot.banks.find((b) => b.id === relAccount.bank_id)?.name ?? null
          : null;
        // Identity = account + type + date + time + amount (the llave
        // in these emails is the destination key — constant per
        // account — never a per-transfer reference).
        const fingerprint =
          d.bank_account_id && d.txn_date
            ? `${ctx.accountId}|${d.bank_account_id}|${d.movement_type}|${d.txn_date}|${d.txn_time ?? ""}|${d.amount}`
            : null;
        const { data: inserted, error: insertErr } = await admin
          .from("transaction_movements")
          .insert({
            account_id: ctx.accountId,
            connection_id: message.connection_id,
            message_id: message.id,
            bank_id: d.bank_id,
            bank_account_id: d.bank_account_id,
            bank_name: relAccount
              ? snapshot.banks.find((b) => b.id === relAccount.bank_id)?.name ?? null
              : null,
            bank_account_name: relAccount?.name ?? null,
            movement_type: d.movement_type,
            amount: d.amount,
            currency: d.currency,
            txn_date: d.txn_date,
            txn_time: d.txn_time,
            received_at: message.received_at,
            payer_name: d.payer_name,
            payer_document: d.payer_document,
            origin_bank: d.origin_bank,
            origin_account_masked: d.origin_account_masked,
            reference: d.reference,
            auth_number: d.auth_number,
            description: d.description,
            processing_status: d.processing_status,
            verification_status: d.verification_status,
            reconciliation_status: "UNRECONCILED",
            review_reason: d.review_reason,
            fingerprint,
            template_id: result.templateId,
            template_version: result.templateVersion,
          })
          .select("id")
          .single();

        if (insertErr) {
          if (insertErr.code === "23505") {
            duplicates++;
            await admin
              .from("transaction_email_messages")
              .update({ result: "DUPLICATE", reason: "DUPLICATE" })
              .eq("id", message.id);
            continue;
          }
          throw insertErr;
        }
        created++;
        await admin
          .from("transaction_email_messages")
          .update({
            result: d.processing_status === "REVIEW_REQUIRED" ? "REVIEW_REQUIRED" : "PROCESSED",
            bank_id: d.bank_id,
            bank_account_id: d.bank_account_id,
            template_id: result.templateId,
            template_version: result.templateVersion,
            extracted: result.extracted,
          })
          .eq("id", message.id);
      } catch (err) {
        errors++;
        const detail = err instanceof GraphError ? err.message : "error desconocido";
        failureDetails.push({ message: message.internet_message_id, error: detail.slice(0, 200) });
        console.error("[POST reprocess-review] message failed:", err);
      }
    }

    await writeAudit(ctx, "reprocessed_review", "transaction_email_messages", null, `${created} creados / ${messages.length} escaneados`);

    if (created > 0) {
      await notifyAdmins(
        admin,
        ctx.accountId,
        "bank_movement_detected",
        "Reproceso: movimientos registrados",
        `El reproceso masivo registró ${created} movimiento(s) (de ${pending.length} mensajes pendientes).`,
      );
    }

    return NextResponse.json({
      ok: true,
      scanned: pending.length,
      created,
      still_review: stillReview,
      duplicates,
      errors,
      failures: failureDetails.slice(0, 10),
    });
  } catch (err) {
    console.error("[POST /api/transactions/reprocess-review]", err);
    const detail =
      err instanceof Error && err.message
        ? err.message
        : typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : null;
    return NextResponse.json(
      { error: detail ? `No se pudo reprocesar: ${detail}` : "No se pudo reprocesar" },
      { status: 500 },
    );
  }
}
