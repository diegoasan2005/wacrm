// ============================================================
// Synchronization runner (spec §48–§54). The ONLY orchestration
// layer: both the cron endpoint and manual syncs execute THIS code
// (spec §52 — no separate manual engine).
//
// Per-connection flow:
//   atomic claim (locked_until/lock_token) → valid access token
//   (refresh + re-encrypt when expiring) → Delta Query walk →
//   metadata gates → body only for candidates → engine → persist
//   message + movement (idempotent) → advance cursor ONLY after
//   durable persistence → schedule next sync → close run row.
//
// Concurrency: the claim UPDATE only matches rows whose lock has
// expired, so two overlapping invocations can never process the
// same connection. Expired locks self-heal on the next claim.
// ============================================================

import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "./admin-client";
import {
  fetchCredentialSecret,
  getEffectiveConfig,
  secretDaysLeft,
} from "./config";
import { decryptSecret, encryptSecret } from "./crypto";
import {
  continueDelta,
  getMessageBody,
  startDeltaSync,
  GraphError,
  type DeltaMessageMeta,
  type DeltaPage,
} from "./graph";
import { refreshAccessToken } from "./oauth";
import { processMessage, type EngineSnapshot } from "./engine/engine";
import type { TransactionEmailConnection, TransactionMovement } from "@/types/transactions";

const LOCK_MINUTES = 15;
const TOKEN_REFRESH_MARGIN_S = 120;

// ------------------------------------------------------------
// Snapshot loader
// ------------------------------------------------------------

export async function loadSnapshot(
  admin: SupabaseClient,
  accountId: string,
): Promise<EngineSnapshot> {
  const [settingsRes, banksRes, accountsRes, sendersRes, exclRes, rulesRes, groupsRes, extRes, tmplRes, relRes] =
    await Promise.all([
      admin.from("transaction_settings").select("*").eq("account_id", accountId).maybeSingle(),
      admin.from("transaction_banks").select("*").eq("account_id", accountId),
      admin.from("transaction_bank_accounts").select("*").eq("account_id", accountId),
      admin.from("transaction_senders").select("*").eq("account_id", accountId),
      admin.from("transaction_exclusions").select("*").eq("account_id", accountId),
      admin.from("transaction_filter_rules").select("*").eq("account_id", accountId),
      admin.from("transaction_filter_groups").select("*").eq("account_id", accountId),
      admin.from("transaction_extraction_rules").select("*").eq("account_id", accountId),
      admin.from("transaction_templates").select("*").eq("account_id", accountId),
      admin
        .from("transaction_bank_account_emails")
        .select("bank_account_id,email_connection_id")
        .eq("account_id", accountId),
    ]);

  const settings = settingsRes.data;
  if (!settings) throw new Error("La configuración general del módulo no existe");

  return {
    settings: settings as EngineSnapshot["settings"],
    banks: (banksRes.data ?? []) as EngineSnapshot["banks"],
    bankAccounts: (accountsRes.data ?? []) as EngineSnapshot["bankAccounts"],
    senders: (sendersRes.data ?? []) as EngineSnapshot["senders"],
    exclusions: (exclRes.data ?? []) as EngineSnapshot["exclusions"],
    filterRules: (rulesRes.data ?? []) as EngineSnapshot["filterRules"],
    filterGroups: (groupsRes.data ?? []) as EngineSnapshot["filterGroups"],
    extractionRules: (extRes.data ?? []) as EngineSnapshot["extractionRules"],
    templates: (tmplRes.data ?? []) as EngineSnapshot["templates"],
    bankAccountEmails: (relRes.data ?? []) as EngineSnapshot["bankAccountEmails"],
  };
}

// ------------------------------------------------------------
// Notifications (reuse the existing table, spec §87)
// ------------------------------------------------------------

export async function notifyAdmins(
  admin: SupabaseClient,
  accountId: string,
  type: string,
  title: string,
  body: string,
): Promise<void> {
  try {
    const { data: members } = await admin
      .from("profiles")
      .select("user_id, account_role")
      .eq("account_id", accountId)
      .in("account_role", ["owner", "admin"]);
    if (!members || members.length === 0) return;
    await admin.from("notifications").insert(
      members.map((m) => ({
        account_id: accountId,
        user_id: m.user_id,
        type,
        title,
        body,
        actor_user_id: null,
      })),
    );
  } catch (err) {
    console.error("[transactions] notification insert failed:", err);
  }
}

/** Fire the secret-expiry alert on the configured thresholds
 *  (90/60/30/15/7/1 days) without repeating the same alert daily. */
async function checkSecretExpiry(
  admin: SupabaseClient,
  accountId: string,
  expiresAt: string | null,
): Promise<void> {
  const days = secretDaysLeft(expiresAt);
  const thresholds = [90, 60, 30, 15, 7, 1];
  if (days === null || !thresholds.includes(days)) return;
  const since = new Date(Date.now() - 20 * 3600 * 1000).toISOString();
  const { count } = await admin
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("account_id", accountId)
    .eq("type", "microsoft_secret_expiring")
    .gte("created_at", since);
  if ((count ?? 0) > 0) return;
  await notifyAdmins(
    admin,
    accountId,
    "microsoft_secret_expiring",
    "El Client Secret de Microsoft Graph vence pronto",
    `El secreto expira en ${days} día(s). Genera uno nuevo en Microsoft Entra ID y actualízalo en Configuración de transacciones.`,
  );
}

// ------------------------------------------------------------
// Access token management
// ------------------------------------------------------------

async function ensureAccessToken(
  admin: SupabaseClient,
  connection: TransactionEmailConnection,
  clientId: string,
  tenant: string,
  clientSecret: string,
): Promise<string | null> {
  const { data: tokenRow } = await admin
    .from("transaction_email_tokens")
    .select("*")
    .eq("connection_id", connection.id)
    .maybeSingle();
  if (!tokenRow?.access_token_encrypted) {
    await markReconnectRequired(admin, connection, "No hay autorización almacenada para esta cuenta");
    return null;
  }
  const expiresAt = tokenRow.expires_at ? new Date(tokenRow.expires_at).getTime() : 0;
  if (expiresAt - Date.now() > TOKEN_REFRESH_MARGIN_S * 1000) {
    try {
      return decryptSecret(tokenRow.access_token_encrypted);
    } catch {
      await markReconnectRequired(
        admin,
        connection,
        "No se pudo descifrar la autorización (¿cambió la clave de cifrado?)",
      );
      return null;
    }
  }

  // Refresh — the connection lock we already hold prevents two
  // concurrent refreshes racing each other.
  let refreshToken: string;
  try {
    if (!tokenRow.refresh_token_encrypted) throw new Error("sin refresh token");
    refreshToken = decryptSecret(tokenRow.refresh_token_encrypted);
  } catch {
    await markReconnectRequired(admin, connection, "La autorización expiró y no hay refresh token");
    return null;
  }
  try {
    const fresh = await refreshAccessToken({ tenant, clientId, clientSecret, refreshToken });
    const { error } = await admin
      .from("transaction_email_tokens")
      .update({
        access_token_encrypted: encryptSecret(fresh.access_token),
        refresh_token_encrypted: fresh.refresh_token
          ? encryptSecret(fresh.refresh_token)
          : tokenRow.refresh_token_encrypted,
        expires_at: new Date(Date.now() + fresh.expires_in * 1000).toISOString(),
        scope: fresh.scope ?? tokenRow.scope,
      })
      .eq("connection_id", connection.id);
    if (error) throw error;
    return fresh.access_token;
  } catch (err) {
    console.error("[transactions] token refresh failed:", err);
    await markReconnectRequired(admin, connection, "Microsoft rechazó la renovación de la autorización");
    return null;
  }
}

async function markReconnectRequired(
  admin: SupabaseClient,
  connection: TransactionEmailConnection,
  detail: string,
): Promise<void> {
  await admin
    .from("transaction_email_connections")
    .update({ auth_status: "RECONNECT_REQUIRED", last_error: detail })
    .eq("id", connection.id);
  await notifyAdmins(
    admin,
    connection.account_id,
    "bank_connection_requires_reconnection",
    "Una cuenta de correo necesita reconexión",
    `La cuenta ${connection.email} requiere volver a autorizarse: ${detail}`,
  );
}

// ------------------------------------------------------------
// Run counters
// ------------------------------------------------------------

interface RunCounters {
  messages_consulted: number;
  candidates: number;
  processed: number;
  ignored: number;
  excluded: number;
  movements_created: number;
  duplicates_confirmed: number;
  possible_duplicates: number;
  review_required: number;
  errors: number;
  errorDetails: Array<{ message: string; error: string }>;
}

function emptyCounters(): RunCounters {
  return {
    messages_consulted: 0,
    candidates: 0,
    processed: 0,
    ignored: 0,
    excluded: 0,
    movements_created: 0,
    duplicates_confirmed: 0,
    possible_duplicates: 0,
    review_required: 0,
    errors: 0,
    errorDetails: [],
  };
}

// ------------------------------------------------------------
// Per-message persistence
// ------------------------------------------------------------

async function messageAlreadyKnown(
  admin: SupabaseClient,
  accountId: string,
  connectionId: string,
  internetMessageId: string,
): Promise<boolean> {
  if (!internetMessageId) return false;
  const { count } = await admin
    .from("transaction_email_messages")
    .select("id", { count: "exact", head: true })
    .eq("account_id", accountId)
    .eq("connection_id", connectionId)
    .eq("internet_message_id", internetMessageId);
  return (count ?? 0) > 0;
}

async function persistMessage(
  admin: SupabaseClient,
  accountId: string,
  connectionId: string,
  runId: string,
  meta: DeltaMessageMeta,
  result: string,
  reason: string | null,
  extracted: Record<string, string> | null,
  templateId: string | null,
  templateVersion: number | null,
  bankId: string | null,
  bankAccountId: string | null,
  storeBody: boolean,
  bodyText: string | null,
): Promise<string | null> {
  const { data, error } = await admin
    .from("transaction_email_messages")
    .insert({
      account_id: accountId,
      connection_id: connectionId,
      run_id: runId,
      message_id: meta.id,
      internet_message_id: meta.internetMessageId,
      sender_email: meta.fromEmail,
      sender_name: meta.fromName,
      subject: meta.subject,
      received_at: meta.receivedDateTime,
      result,
      reason,
      bank_id: bankId,
      bank_account_id: bankAccountId,
      template_id: templateId,
      template_version: templateVersion,
      extracted: extracted ?? null,
      body_content: storeBody && bodyText ? bodyText.slice(0, 50_000) : null,
      body_stored: Boolean(storeBody && bodyText),
    })
    .select("id")
    .single();
  if (error) {
    // 23505 → a concurrent run persisted the same message first.
    if (error.code === "23505") return null;
    throw error;
  }
  return data?.id ?? null;
}

interface MovementDraftRow {
  movement_type: string;
  amount: string | null;
  currency: string;
  txn_date: string | null;
  txn_time: string | null;
  payer_name: string | null;
  payer_document: string | null;
  origin_bank: string | null;
  origin_account_masked: string | null;
  last_digits: string | null;
  reference: string | null;
  auth_number: string | null;
  description: string | null;
  bank_id: string | null;
  bank_account_id: string | null;
  processing_status: TransactionMovement["processing_status"];
  verification_status: TransactionMovement["verification_status"];
  review_reason: string | null;
}

function buildMovementRow(
  accountId: string,
  connectionId: string,
  messageId: string | null,
  meta: DeltaMessageMeta,
  draft: MovementDraftRow,
  templateId: string | null,
  templateVersion: number | null,
) {
  const fingerprint =
    draft.bank_account_id && draft.txn_date && draft.reference
      ? `${accountId}|${draft.bank_account_id}|${draft.movement_type}|${draft.txn_date}|${draft.reference}`
      : null;
  return {
    account_id: accountId,
    connection_id: connectionId,
    message_id: messageId,
    bank_id: draft.bank_id,
    bank_account_id: draft.bank_account_id,
    movement_type: draft.movement_type,
    amount: draft.amount,
    currency: draft.currency,
    txn_date: draft.txn_date,
    txn_time: draft.txn_time,
    received_at: meta.receivedDateTime,
    payer_name: draft.payer_name,
    payer_document: draft.payer_document,
    origin_bank: draft.origin_bank,
    origin_account_masked: draft.origin_account_masked,
    reference: draft.reference,
    auth_number: draft.auth_number,
    description: draft.description,
    processing_status: draft.processing_status,
    verification_status: draft.verification_status,
    reconciliation_status: "UNRECONCILED",
    review_reason: draft.review_reason,
    fingerprint,
    template_id: templateId,
    template_version: templateVersion,
  };
}

/** Duplicate gates BEFORE insert (spec §75): exact fingerprint →
 *  duplicate confirmed; same account+amount+date with a different
 *  reference → possible duplicate (registers for review). */
async function classifyDuplicate(
  admin: SupabaseClient,
  accountId: string,
  row: ReturnType<typeof buildMovementRow>,
): Promise<"none" | "confirmed" | "possible"> {
  if (row.bank_account_id && row.txn_date && row.reference) {
    const { count } = await admin
      .from("transaction_movements")
      .select("id", { count: "exact", head: true })
      .eq("account_id", accountId)
      .eq("bank_account_id", row.bank_account_id)
      .eq("movement_type", row.movement_type)
      .eq("txn_date", row.txn_date)
      .eq("reference", row.reference);
    if ((count ?? 0) > 0) return "confirmed";
  }
  if (row.bank_account_id && row.txn_date) {
    const { count } = await admin
      .from("transaction_movements")
      .select("id", { count: "exact", head: true })
      .eq("account_id", accountId)
      .eq("bank_account_id", row.bank_account_id)
      .eq("amount", row.amount ?? "")
      .eq("txn_date", row.txn_date)
      .neq("processing_status", "IGNORED");
    if ((count ?? 0) > 0) return "possible";
  }
  return "none";
}

async function linkReversal(
  admin: SupabaseClient,
  accountId: string,
  movementId: string,
  reference: string | null,
): Promise<void> {
  if (!reference) return;
  const { data } = await admin
    .from("transaction_movements")
    .select("id")
    .eq("account_id", accountId)
    .eq("reference", reference)
    .neq("id", movementId)
    .order("processed_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (data?.id) {
    await admin
      .from("transaction_movements")
      .update({ reversed_by_movement_id: movementId, verification_status: "REVERSED" })
      .eq("id", data.id);
  }
}

// ------------------------------------------------------------
// Page processing
// ------------------------------------------------------------

async function processDeltaPage(
  admin: SupabaseClient,
  accountId: string,
  conn: TransactionEmailConnection,
  runId: string,
  snapshot: EngineSnapshot,
  accessToken: string,
  importFrom: string | null,
  counters: RunCounters,
  messages: DeltaMessageMeta[],
): Promise<void> {
  const storeContent = snapshot.settings.store_candidate_content;

  for (const meta of messages) {
    counters.messages_consulted++;
    if (counters.messages_consulted > snapshot.settings.max_messages_per_run) {
      counters.messages_consulted--;
      return;
    }
    if (meta.removed) continue; // mailbox deletions never touch history

    try {
      if (!meta.internetMessageId) {
        counters.ignored++;
        continue;
      }
      if (await messageAlreadyKnown(admin, accountId, conn.id, meta.internetMessageId)) {
        counters.duplicates_confirmed++;
        continue;
      }
      if (
        importFrom &&
        meta.receivedDateTime &&
        new Date(meta.receivedDateTime) < new Date(`${importFrom}T00:00:00Z`)
      ) {
        counters.ignored++;
        continue;
      }

      // Metadata gates first — body fetched ONLY for candidates.
      const preResult = processMessage(snapshot, toEngineInput(conn, meta), null);
      if (preResult.outcome === "EXCLUDED") {
        counters.excluded++;
        // Excluded content is NEVER stored (spec §41); metadata only.
        await persistMessage(
          admin, accountId, conn.id, runId, meta,
          "EXCLUDED", preResult.reason, null, null, null, null, null, false, null,
        );
        continue;
      }
      if (preResult.outcome === "NOT_CANDIDATE" && !preResult.needsBody) {
        counters.ignored++;
        await persistMessage(
          admin, accountId, conn.id, runId, meta,
          "IGNORED", preResult.reason, null, null, null, null, null, false, null,
        );
        continue;
      }

      counters.candidates++;
      const body = preResult.needsBody ? await getMessageBody(accessToken, meta.id) : { content: "", contentType: "text" };
      const result = processMessage(snapshot, toEngineInput(conn, meta), body);

      if (result.regexErrors.length > 0) {
        counters.errors += result.regexErrors.length;
        for (const e of result.regexErrors) {
          counters.errorDetails.push({ message: meta.internetMessageId, error: e });
        }
      }

      if (result.outcome === "IGNORED") {
        counters.ignored++;
        await persistMessage(
          admin, accountId, conn.id, runId, meta,
          "IGNORED", result.reason, null, null, null, null, null, false, null,
        );
        continue;
      }

      // REVIEW / PROCESSED — persist the message + movement.
      const draft = result.movement;
      const messageId = await persistMessage(
        admin, accountId, conn.id, runId, meta,
        result.outcome === "REVIEW" ? "REVIEW_REQUIRED" : "PROCESSED",
        result.reason,
        result.extracted,
        result.templateId,
        result.templateVersion,
        draft?.bank_id ?? null,
        draft?.bank_account_id ?? null,
        storeContent,
        body.content,
      );
      if (!messageId) continue; // concurrent run won

      if (!draft) {
        counters.review_required++;
        continue;
      }

      const row = buildMovementRow(
        accountId, conn.id, messageId, meta, draft, result.templateId, result.templateVersion,
      );
      const dup = await classifyDuplicate(admin, accountId, row);
      if (dup === "confirmed") {
        counters.duplicates_confirmed++;
        await admin
          .from("transaction_email_messages")
          .update({ result: "DUPLICATE", reason: "DUPLICATE" })
          .eq("id", messageId);
        continue;
      }
      if (dup === "possible") {
        row.processing_status = "REVIEW_REQUIRED";
        row.review_reason = "POSSIBLE_DUPLICATE";
        counters.possible_duplicates++;
        counters.review_required++;
      } else if (result.outcome === "REVIEW") {
        counters.review_required++;
      }

      const { data: inserted, error: insertErr } = await admin
        .from("transaction_movements")
        .insert(row)
        .select("id, movement_type, reference")
        .single();
      if (insertErr) {
        if (insertErr.code === "23505") {
          // Unique fingerprint index caught a race — confirmed dup.
          counters.duplicates_confirmed++;
          await admin
            .from("transaction_email_messages")
            .update({ result: "DUPLICATE", reason: "DUPLICATE" })
            .eq("id", messageId);
          continue;
        }
        throw insertErr;
      }

      counters.movements_created++;
      counters.processed++;
      if (row.movement_type === "REVERSO") {
        await linkReversal(admin, accountId, inserted.id, row.reference);
      }
    } catch (err) {
      counters.errors++;
      counters.errorDetails.push({
        message: meta.internetMessageId || meta.id,
        error: err instanceof Error ? err.message.slice(0, 300) : "error desconocido",
      });
      console.error("[transactions] message processing failed:", err);
      // One bad message never stops the batch (spec §47).
    }
  }
}

function toEngineInput(
  conn: TransactionEmailConnection,
  meta: DeltaMessageMeta,
) {
  return {
    connectionId: conn.id,
    messageId: meta.id,
    internetMessageId: meta.internetMessageId,
    fromEmail: meta.fromEmail,
    fromName: meta.fromName,
    toRecipients: meta.toRecipients,
    subject: meta.subject,
    receivedAt: meta.receivedDateTime,
  };
}

// ------------------------------------------------------------
// Main run
// ------------------------------------------------------------

export interface SyncResult {
  ok: boolean;
  skipped?: "locked" | "not_authorized" | "no_folder" | "not_configured" | "auto_disabled";
  runId?: string;
  error?: string;
}

export async function runConnectionSync(
  accountId: string,
  connectionId: string,
  runType: "AUTO" | "MANUAL",
  userId: string | null,
): Promise<SyncResult> {
  const admin = supabaseAdmin();
  const now = new Date();

  // 1. Load connection + effective integration config.
  const { data: connection } = await admin
    .from("transaction_email_connections")
    .select("*")
    .eq("id", connectionId)
    .eq("account_id", accountId)
    .maybeSingle();
  if (!connection) return { ok: false, skipped: "not_authorized", error: "Conexión no encontrada" };
  const conn = connection as TransactionEmailConnection;

  const effective = await getEffectiveConfig(admin, accountId);
  if (!effective) return { ok: false, skipped: "not_configured", error: "No hay integración configurada" };
  const { integration } = effective;
  if (!integration.is_active) {
    return {
      ok: false,
      skipped: "not_configured",
      error: "La integración Microsoft Graph está desactivada",
    };
  }

  if (!conn.folder_id) {
    return { ok: false, skipped: "no_folder", error: "La conexión no tiene carpeta seleccionada" };
  }
  if (conn.auth_status !== "AUTHORIZED") {
    return { ok: false, skipped: "not_authorized", error: "La cuenta no está autorizada" };
  }
  if (!conn.auto_sync && runType === "AUTO") {
    return { ok: false, skipped: "auto_disabled" };
  }

  // 2. Atomic claim — the UPDATE only matches rows whose lock has
  // expired, so overlapping invocations can't share a connection.
  const lockToken = crypto.randomUUID();
  const { data: claimed } = await admin
    .from("transaction_email_connections")
    .update({ locked_until: new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString(), lock_token: lockToken })
    .eq("id", connectionId)
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .select("id")
    .maybeSingle();
  if (!claimed) return { ok: false, skipped: "locked", error: "Otra ejecución está procesando esta cuenta" };

  const runCounters = emptyCounters();
  const startedAt = Date.now();
  let runId: string | undefined;

  try {
    // 3. Run row (for the history UI) + config checks.
    const { data: runRow } = await admin
      .from("transaction_sync_runs")
      .insert({
        account_id: accountId,
        connection_id: connectionId,
        run_type: runType,
        status: "RUNNING",
        triggered_by: userId,
      })
      .select("id")
      .single();
    runId = runRow?.id;

    const clientSecret = await fetchCredentialSecret(admin, accountId, integration.id);
    if (!clientSecret) throw new Error("El Client Secret no está configurado");
    await checkSecretExpiry(admin, accountId, integration.secret_expires_at);

    const accessToken = await ensureAccessToken(
      admin,
      conn,
      integration.client_id,
      integration.tenant_id,
      clientSecret,
    );
    if (!accessToken) throw new Error("Sin autorización vigente para esta cuenta de correo");

    const snapshot = await loadSnapshot(admin, accountId);

    // 4. Delta walk — start or continue from the stored cursor.
    let page: DeltaPage = conn.delta_link
      ? await continueDelta(accessToken, conn.delta_link)
      : await startDeltaSync(accessToken, conn.folder_id);
    let latestDeltaLink: string | null = null;

    for (;;) {
      latestDeltaLink = page.deltaLink ?? null;
      await processDeltaPage(
        admin, accountId, conn, runId ?? "", snapshot, accessToken,
        conn.import_from_date ?? snapshot.settings.import_from_date ?? null,
        runCounters, page.messages,
      );
      if (!page.nextLink) break;
      if (runCounters.messages_consulted >= snapshot.settings.max_messages_per_run) break;
      page = await continueDelta(accessToken, page.nextLink);
    }

    // 5. Cursor advances ONLY now — every consumed message was
    // persisted durably above (spec §47).
    if (latestDeltaLink) {
      await admin
        .from("transaction_email_connections")
        .update({ delta_link: latestDeltaLink })
        .eq("id", connectionId);
    }

    // 6. Schedule + close.
    const interval = conn.sync_interval_minutes ?? integration.sync_interval_minutes ?? 5;
    const nextAt = new Date(Date.now() + interval * 60_000).toISOString();
    const hadErrors = runCounters.errors > 0;
    await admin
      .from("transaction_email_connections")
      .update({
        locked_until: null,
        lock_token: null,
        last_sync_at: now.toISOString(),
        last_success_sync_at: now.toISOString(),
        next_sync_at: nextAt,
        last_error: hadErrors ? `${runCounters.errors} mensaje(s) con error` : null,
        retry_count: 0,
        auth_status: "AUTHORIZED",
      })
      .eq("id", connectionId);

    if (runId) {
      await admin
        .from("transaction_sync_runs")
        .update({
          finished_at: new Date().toISOString(),
          duration_ms: Date.now() - startedAt,
          status: hadErrors ? "PARTIAL" : "SUCCESS",
          messages_consulted: runCounters.messages_consulted,
          candidates: runCounters.candidates,
          processed: runCounters.processed,
          ignored: runCounters.ignored,
          excluded: runCounters.excluded,
          movements_created: runCounters.movements_created,
          duplicates_confirmed: runCounters.duplicates_confirmed,
          possible_duplicates: runCounters.possible_duplicates,
          review_required: runCounters.review_required,
          errors: runCounters.errors,
          error_detail: runCounters.errorDetails.length ? runCounters.errorDetails : null,
          next_sync_at: nextAt,
        })
        .eq("id", runId);
    }

    // 7. Notifications — one per run, never per message.
    if (snapshot.settings.notifications_enabled) {
      if (runCounters.movements_created > 0) {
        await notifyAdmins(
          admin,
          accountId,
          "bank_movement_detected",
          "Nuevos movimientos detectados",
          `Se registraron ${runCounters.movements_created} movimiento(s) desde ${conn.email}${
            runCounters.review_required > 0
              ? ` (${runCounters.review_required} requieren revisión)`
              : ""
          }.`,
        );
      }
      if (hadErrors) {
        await notifyAdmins(
          admin,
          accountId,
          "bank_sync_failed",
          "Sincronización con errores",
          `La sincronización de ${conn.email} terminó con ${runCounters.errors} error(es).`,
        );
      }
    }

    return { ok: true, runId };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    console.error("[transactions] sync failed:", err);

    const isAuth = err instanceof GraphError && (err.status === 401 || err.status === 403);

    // Invalid cursor → controlled recovery (§48): drop it; the next
    // run re-enumerates and idempotency prevents duplicates.
    if (err instanceof GraphError && err.status === 400 && conn.delta_link) {
      await admin
        .from("transaction_email_connections")
        .update({ delta_link: null, last_error: "Cursor inválido — se reinicializará en la próxima ejecución" })
        .eq("id", connectionId);
    } else if (isAuth) {
      await admin
        .from("transaction_email_connections")
        .update({
          locked_until: null,
          lock_token: null,
          auth_status: "RECONNECT_REQUIRED",
          last_error: "Autorización rechazada por Microsoft",
        })
        .eq("id", connectionId);
    } else {
      // Retrievable: progressive backoff (spec §51).
      const retries = (conn.retry_count ?? 0) + 1;
      const backoffMin = Math.min(2 ** Math.min(retries, 5), 60);
      const interval = conn.sync_interval_minutes ?? integration.sync_interval_minutes ?? 5;
      await admin
        .from("transaction_email_connections")
        .update({
          locked_until: null,
          lock_token: null,
          last_error: message.slice(0, 500),
          retry_count: retries,
          next_sync_at: new Date(Date.now() + Math.min(backoffMin, interval) * 60_000).toISOString(),
        })
        .eq("id", connectionId);
    }

    if (runId) {
      await admin
        .from("transaction_sync_runs")
        .update({
          finished_at: new Date().toISOString(),
          duration_ms: Date.now() - startedAt,
          status: "ERROR",
          messages_consulted: runCounters.messages_consulted,
          candidates: runCounters.candidates,
          processed: runCounters.processed,
          ignored: runCounters.ignored,
          excluded: runCounters.excluded,
          movements_created: runCounters.movements_created,
          duplicates_confirmed: runCounters.duplicates_confirmed,
          possible_duplicates: runCounters.possible_duplicates,
          review_required: runCounters.review_required,
          errors: runCounters.errors,
          error_detail: runCounters.errorDetails.length ? runCounters.errorDetails : null,
          result_description: message.slice(0, 500),
        })
        .eq("id", runId);
    }

    if (isAuth) {
      await notifyAdmins(
        admin,
        accountId,
        "bank_connection_requires_reconnection",
        "Una cuenta de correo necesita reconexión",
        `La cuenta ${conn.email} fue rechazada por Microsoft — vuelve a autorizarla.`,
      );
    } else {
      await notifyAdmins(
        admin,
        accountId,
        "bank_sync_failed",
        "Error de sincronización",
        `La sincronización de ${conn.email} falló: ${message.slice(0, 200)}`,
      );
    }
    return { ok: false, error: message, runId };
  } finally {
    // Only clear OUR lock — a newer execution keeps its own.
    await admin
      .from("transaction_email_connections")
      .update({ locked_until: null, lock_token: null })
      .eq("id", connectionId)
      .eq("lock_token", lockToken);
  }
}

// ------------------------------------------------------------
// Due-connections scan for the cron (§51): only ACTIVE,
// AUTHORIZED, auto-enabled connections with a folder and no live
// lock; the integration must still be active (§86).
// ------------------------------------------------------------

export async function runDueConnections(limit = 10): Promise<number> {
  const admin = supabaseAdmin();
  const nowIso = new Date().toISOString();
  const { data: due } = await admin
    .from("transaction_email_connections")
    .select("id, account_id")
    .eq("auto_sync", true)
    .eq("auth_status", "AUTHORIZED")
    .not("folder_id", "is", null)
    .or(`locked_until.is.null,locked_until.lt.${nowIso}`)
    .or(`next_sync_at.is.null,next_sync_at.lte.${nowIso}`)
    .limit(limit);
  if (!due || due.length === 0) return 0;

  let ran = 0;
  const seenAccounts = new Set<string>();
  for (const row of due) {
    const accountId = row.account_id as string;
    let active = true;
    if (!seenAccounts.has(accountId)) {
      const effective = await getEffectiveConfig(admin, accountId);
      active = Boolean(effective?.integration.is_active);
      seenAccounts.add(accountId);
    }
    if (!active) continue;
    const res = await runConnectionSync(accountId, row.id as string, "AUTO", null);
    if (res.ok || (!res.skipped && res.error)) ran++; // attempted (even if it errored)
  }
  return ran;
}
