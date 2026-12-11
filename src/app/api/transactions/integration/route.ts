// ============================================================
// /api/transactions/integration — Microsoft Graph integration
// management (spec §15, §22, §24, §26).
//
//   GET    admin+  — integration row + derived read-only params
//                    (authority, redirect URI, scopes, secret state).
//                    The secret VALUE never leaves the server.
//   PATCH  owner   — edit the app-registration fields.
//   POST   owner   — actions:
//     seed        load non-confidential Entra reference values
//     secret      ingest/rotate the Client Secret (encrypted)
//     activate    flip is_active ON (after validation)
//     deactivate  flip is_active OFF
//     test        structural validation (spec §24) — reports what
//                 is configured vs. what is LIVE; never registers
//                 transactions.
// ============================================================

import { NextResponse } from "next/server";
import { pickFields, requireTx, toErrorResponse, fieldErrorResponse, F } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";
import {
  deriveAuthority,
  deriveRedirectUri,
  deriveScopes,
  fetchCredentialSecret,
  getEffectiveConfig,
  invalidateTransactionsConfigCache,
  MS_GRAPH_URL,
  secretDaysLeft,
  ensureSettings,
} from "@/lib/transactions/config";
import { encryptSecret, isCryptoConfigured } from "@/lib/transactions/crypto";
import { supabaseAdmin } from "@/lib/transactions/admin-client";

export async function GET() {
  try {
    const ctx = await requireTx("config");
    const effective = await getEffectiveConfig(ctx.supabase, ctx.accountId);
    const settings = await ensureSettings(ctx.supabase, ctx.accountId);
    const { data: connections } = await ctx.supabase
      .from("transaction_email_connections")
      .select("id, email, auth_status, folder_name, auto_sync, last_success_sync_at")
      .eq("account_id", ctx.accountId)
      .order("created_at", { ascending: true });

    if (!effective) {
      return NextResponse.json({
        integration: null,
        pending_configuration: true,
        derived: {
          authority: null,
          redirect_uri: deriveRedirectUri(),
          graph_url: MS_GRAPH_URL,
          scopes: deriveScopes(),
          crypto_configured: isCryptoConfigured(),
        },
        connections: connections ?? [],
        settings,
      });
    }
    return NextResponse.json({
      integration: effective.integration,
      pending_configuration: false,
      derived: { ...effective.derived, crypto_configured: isCryptoConfigured() },
      connections: connections ?? [],
      settings,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requireTx("integration");
    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });

    const effective = await getEffectiveConfig(ctx.supabase, ctx.accountId);
    if (!effective) {
      return NextResponse.json({ error: "No hay integración — usa Cargar datos iniciales" }, { status: 404 });
    }

    const { SCHEMA_REGISTRY } = await import("@/lib/transactions/api");
    const schema = SCHEMA_REGISTRY.get("transaction_microsoft_integrations")!;
    const parsed = pickFields(body, schema);
    if (Object.keys(parsed).length === 0) {
      return NextResponse.json({ error: "Nada que actualizar" }, { status: 400 });
    }

    // Editing the app registration invalidates the authorized
    // connections when the identity of the app changes (spec §26).
    const identityChanged =
      ("client_id" in parsed && parsed.client_id !== effective.integration.client_id) ||
      ("tenant_id" in parsed && parsed.tenant_id !== effective.integration.tenant_id);

    const { data, error } = await ctx.supabase
      .from("transaction_microsoft_integrations")
      .update({ ...parsed, updated_by: ctx.userId })
      .eq("id", effective.integration.id)
      .eq("account_id", ctx.accountId)
      .select("*")
      .single();
    if (error) {
      console.error("[PATCH /api/transactions/integration]", error);
      return NextResponse.json({ error: "No se pudo guardar la integración" }, { status: 500 });
    }

    if (identityChanged) {
      await ctx.supabase
        .from("transaction_email_connections")
        .update({ auth_status: "NOT_AUTHORIZED" })
        .eq("account_id", ctx.accountId)
        .eq("integration_id", effective.integration.id);
    }

    invalidateTransactionsConfigCache(ctx.accountId);
    return NextResponse.json({ integration: data });
  } catch (err) {
    return fieldErrorResponse(err);
  }
}

interface TestCheck {
  key: string;
  ok: boolean;
  detail: string;
  /** structural | credentials | mailbox — what the check proves. */
  level: "structural" | "credentials" | "mailbox";
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTx("integration");
    const body = (await request.json().catch(() => ({}))) as { action?: string };
    const action = body.action ?? "";

    const effective = await getEffectiveConfig(ctx.supabase, ctx.accountId);
    const integration = effective?.integration ?? null;

    switch (action) {
      case "secret": {
        // { action:"secret", client_secret, secret_id, secret_description, secret_expires_at }
        const secretBody = body as {
          client_secret?: unknown;
          secret_id?: unknown;
          secret_description?: unknown;
          secret_expires_at?: unknown;
        };
        const clientSecret = typeof secretBody.client_secret === "string" ? secretBody.client_secret.trim() : "";
        if (!clientSecret) {
          return NextResponse.json({ error: "El Client Secret está vacío" }, { status: 400 });
        }
        if (clientSecret.length < 8 || /\s/.test(clientSecret)) {
          return NextResponse.json({ error: "El Client Secret no parece válido" }, { status: 400 });
        }
        if (!integration) {
          return NextResponse.json({ error: "No hay integración — usa Cargar datos iniciales" }, { status: 404 });
        }
        if (!isCryptoConfigured()) {
          return NextResponse.json(
            { error: "TRANSACTIONS_ENCRYPTION_KEY no está configurada — no se puede almacenar el secreto" },
            { status: 503 },
          );
        }
        const parsed = pickFields(secretBody, {
          secret_id: F.strOrNull(100),
          secret_description: F.strOrNull(200),
          secret_expires_at: F.dateOrNull,
        });

        // Server-only table (RLS: zero client policies) — the write
        // MUST go through the service client.
        const { error: credErr } = await supabaseAdmin()
          .from("transaction_microsoft_credentials")
          .upsert(
            {
              account_id: ctx.accountId,
              integration_id: integration.id,
              secret_encrypted: encryptSecret(clientSecret),
              key_version: "v1",
              updated_by: ctx.userId,
            },
            { onConflict: "integration_id" },
          );
        if (credErr) {
          console.error("[POST integration/secret] upsert:", credErr);
          return NextResponse.json({ error: "No se pudo guardar el secreto" }, { status: 500 });
        }

        const { error: metaErr } = await ctx.supabase
          .from("transaction_microsoft_integrations")
          .update({
            ...parsed,
            // The replaced credential resets the validation state.
            status: "PENDING_VALIDATION",
            last_error: null,
            updated_by: ctx.userId,
          })
          .eq("id", integration.id)
          .eq("account_id", ctx.accountId);
        if (metaErr) throw metaErr;

        invalidateTransactionsConfigCache(ctx.accountId);
        return NextResponse.json({ ok: true });
      }

      case "activate": {
        if (!integration) {
          return NextResponse.json({ error: "No hay integración configurada" }, { status: 404 });
        }
        // A test must pass before activation — structural minimums
        // enforced here regardless of what the UI showed.
        const secret = await fetchCredentialSecret(ctx.supabase, ctx.accountId, integration.id);
        const checks = structuralChecks(integration, Boolean(secret));
        const failing = checks.filter((c) => !c.ok && c.level === "structural");
        if (!secret || failing.length > 0) {
          return NextResponse.json(
            { error: "La configuración no está lista para activarse", checks },
            { status: 409 },
          );
        }
        const { error } = await ctx.supabase
          .from("transaction_microsoft_integrations")
          .update({ is_active: true, status: "ACTIVE", updated_by: ctx.userId })
          .eq("id", integration.id)
          .eq("account_id", ctx.accountId);
        if (error) throw error;
        invalidateTransactionsConfigCache(ctx.accountId);
        return NextResponse.json({ ok: true });
      }

      case "deactivate": {
        if (!integration) {
          return NextResponse.json({ error: "No hay integración configurada" }, { status: 404 });
        }
        const { error } = await ctx.supabase
          .from("transaction_microsoft_integrations")
          .update({ is_active: false, status: "DISABLED", updated_by: ctx.userId })
          .eq("id", integration.id)
          .eq("account_id", ctx.accountId);
        if (error) throw error;
        invalidateTransactionsConfigCache(ctx.accountId);
        return NextResponse.json({ ok: true });
      }

      case "test": {
        // Structural validation + credential presence + per-mailbox
        // authorization state (spec §24: differentiated levels).
        if (!integration) {
          return NextResponse.json(
            {
              checks: [
                { key: "integration", ok: false, detail: "No hay integración registrada", level: "structural" },
              ] satisfies TestCheck[],
              all_ok: false,
            },
            { status: 200 },
          );
        }
        const secret = await fetchCredentialSecret(ctx.supabase, ctx.accountId, integration.id);
        const checks = structuralChecks(integration, Boolean(secret));

        const { data: connections } = await ctx.supabase
          .from("transaction_email_connections")
          .select("email, auth_status, folder_id")
          .eq("account_id", ctx.accountId);
        for (const conn of connections ?? []) {
          checks.push({
            key: `mailbox:${conn.email}`,
            ok: conn.auth_status === "AUTHORIZED" && Boolean(conn.folder_id),
            detail:
              conn.auth_status === "AUTHORIZED"
                ? conn.folder_id
                  ? "Autorizada y con carpeta seleccionada"
                  : "Autorizada — falta seleccionar carpeta"
                : "Sin autorización vigente",
            level: "mailbox",
          });
        }

        await ctx.supabase
          .from("transaction_microsoft_integrations")
          .update({
            last_validated_at: new Date().toISOString(),
            last_validation_result: checks.every((c) => c.ok) ? "OK" : "INCOMPLETA",
            updated_by: ctx.userId,
          })
          .eq("id", integration.id)
          .eq("account_id", ctx.accountId);
        invalidateTransactionsConfigCache(ctx.accountId);

        return NextResponse.json({ checks, all_ok: checks.every((c) => c.ok) });
      }

      default:
        return NextResponse.json({ error: "Acción desconocida" }, { status: 400 });
    }
  } catch (err) {
    return fieldErrorResponse(err);
  }
}

function structuralChecks(
  integration: NonNullable<Awaited<ReturnType<typeof getEffectiveConfig>>>["integration"],
  hasSecret: boolean,
): TestCheck[] {
  const days = secretDaysLeft(integration.secret_expires_at);
  const uri = deriveRedirectUri();
  const checks: TestCheck[] = [
    {
      key: "client_id",
      ok: /^[0-9a-fA-F-]{36}$/.test(integration.client_id),
      detail: integration.client_id ? `Client ID: ${integration.client_id}` : "Falta el Client ID",
      level: "structural",
    },
    {
      key: "client_secret",
      ok: hasSecret,
      detail: hasSecret ? "Credencial configurada" : "Falta el Client Secret — ingrésalo desde la interfaz",
      level: "credentials",
    },
    {
      key: "secret_expiry",
      ok: days === null || days > 0,
      detail:
        days === null
          ? "Sin fecha de expiración registrada"
          : days > 0
            ? `El secreto expira en ${days} día(s)`
            : "El secreto está vencido — reemplázalo",
      level: "credentials",
    },
    {
      key: "tenant",
      ok: ["consumers", "organizations", "common"].includes(integration.tenant_id) || /^[0-9a-fA-F-]{36}$/.test(integration.tenant_id),
      detail: `Tenant de autenticación: ${integration.tenant_id}`,
      level: "structural",
    },
    {
      key: "authority",
      ok: true,
      detail: deriveAuthority(integration.tenant_id),
      level: "structural",
    },
    {
      key: "redirect_uri",
      ok: uri.startsWith("https://") || process.env.NODE_ENV !== "production",
      detail: `${uri} — debe estar registrada en Microsoft Entra ID como URI de redirección (tipo Web)`,
      level: "structural",
    },
    {
      key: "graph_url",
      ok: true,
      detail: MS_GRAPH_URL,
      level: "structural",
    },
    {
      key: "scopes",
      ok: true,
      detail: deriveScopes().join(" "),
      level: "structural",
    },
    {
      key: "default_folder",
      ok: Boolean(integration.default_folder),
      detail: `Carpeta predeterminada: ${integration.default_folder || "(vacía)"}`,
      level: "structural",
    },
    {
      key: "sync_interval",
      ok: integration.sync_interval_minutes >= 1,
      detail: `Frecuencia: ${integration.sync_interval_minutes} min`,
      level: "structural",
    },
  ];
  return checks;
}
