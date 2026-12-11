// ============================================================
// Centralized effective-configuration service for Microsoft Graph
// (spec §11). The ONLY place that knows how the hybrid model
// assembles a usable config:
//
//   DB (transaction_microsoft_integrations)  → operational params
//   DB (transaction_microsoft_credentials)   → encrypted secret
//   env  (NEXT_PUBLIC_SITE_URL)              → redirect URI
//   derived                                  → authority
//   constants                                → graph URL + scopes
//
// Consumers (OAuth flows, sync engine, simulator) call
// getEffectiveConfig() — never their own queries — so a config is
// always used as one consistent set; credentials of different app
// registrations are never mixed.
//
// Caching (spec §12): non-sensitive rows are cached in-memory for
// 60s per account and invalidated explicitly on every mutation
// (publish / credential change / activation / connection change).
// The DECRYPTED secret is never cached — fetchCredentialSecret()
// decrypts on demand, only when a Graph call needs it.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import type { TransactionIntegration, TransactionSettings } from "@/types/transactions";
import { getSiteUrl } from "@/lib/site-url";
import { decryptSecret, isCryptoConfigured } from "./crypto";
import { supabaseAdmin } from "./admin-client";

// ------------------------------------------------------------
// Server-controlled constants (spec §20–§21) — never editable
// from the UI, never stored in the DB.
// ------------------------------------------------------------
export const MS_GRAPH_URL = "https://graph.microsoft.com/v1.0";
export const MS_LOGIN_BASE = "https://login.microsoftonline.com";
export const MS_CALLBACK_PATH = "/api/microsoft/callback";
/** openid/profile/offline_access are added implicitly by the
 *  identity platform for code flows; requesting them explicitly
 *  is allowed and keeps intent auditable. Mail.Read is the only
 *  mailbox permission — nothing writable, nothing sendable. */
export const MS_SCOPES = [
  "openid",
  "profile",
  "offline_access",
  "User.Read",
  "Mail.Read",
] as const;

const VALID_TENANTS = ["consumers", "organizations", "common"] as const;
export type MsSharedTenant = (typeof VALID_TENANTS)[number];

export function isValidTenant(tenant: string): boolean {
  return (
    (VALID_TENANTS as readonly string[]).includes(tenant) ||
    /^[0-9a-fA-F-]{36}$/.test(tenant)
  );
}

/** Authority derived from the tenant (spec §19) — read-only param. */
export function deriveAuthority(tenantId: string): string {
  return `${MS_LOGIN_BASE}/${tenantId}`;
}

/** Redirect URI built from the EXISTING site-url helper (spec §18).
 *  Never hardcoded, never stored, never user-input. */
export function deriveRedirectUri(): string {
  return `${getSiteUrl()}${MS_CALLBACK_PATH}`;
}

export function deriveScopes(): string[] {
  return [...MS_SCOPES];
}

// ------------------------------------------------------------
// Status model (spec §25)
// ------------------------------------------------------------

const EXPIRING_WARNING_DAYS = 30;

export function secretDaysLeft(secretExpiresAt: string | null): number | null {
  if (!secretExpiresAt) return null;
  const expiry = new Date(`${secretExpiresAt}T00:00:00Z`).getTime();
  if (Number.isNaN(expiry)) return null;
  return Math.ceil((expiry - Date.now()) / 86_400_000);
}

/**
 * Effective status: administrative flag + validation state +
 * credential lifetime, collapsed for display and gating.
 */
export function computeEffectiveStatus(
  integration: Pick<
    TransactionIntegration,
    "is_active" | "status" | "client_id" | "secret_expires_at"
  >,
  hasSecret: boolean,
): TransactionIntegration["status"] {
  const days = secretDaysLeft(integration.secret_expires_at);
  if (days !== null && days <= 0) return "SECRET_EXPIRED";
  if (!integration.client_id || !hasSecret) return "NOT_CONFIGURED";
  if (!integration.is_active) {
    if (integration.status === "ACTIVE") return "DISABLED";
    return integration.status;
  }
  if (integration.status === "ACTIVE" && days !== null && days <= EXPIRING_WARNING_DAYS) {
    return "SECRET_EXPIRING";
  }
  return integration.is_active && integration.status === "NOT_CONFIGURED"
    ? "PENDING_VALIDATION"
    : integration.status;
}

// ------------------------------------------------------------
// In-memory cache of NON-SENSITIVE config rows
// ------------------------------------------------------------
interface CacheEntry {
  integration: TransactionIntegration | null;
  settings: TransactionSettings | null;
  hasSecret: boolean;
  fetchedAt: number;
}

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, CacheEntry>();

/** Invalidate after any config mutation (spec §12). */
export function invalidateTransactionsConfigCache(accountId?: string): void {
  if (accountId) cache.delete(accountId);
  else cache.clear();
}

function readCache(accountId: string): CacheEntry | null {
  const hit = cache.get(accountId);
  if (!hit) return null;
  if (Date.now() - hit.fetchedAt > CACHE_TTL_MS) {
    cache.delete(accountId);
    return null;
  }
  return hit;
}

// ------------------------------------------------------------
// Loaders
// ------------------------------------------------------------

/** Ensure the per-account settings row exists (singleton). */
export async function ensureSettings(
  supabase: SupabaseClient,
  accountId: string,
): Promise<TransactionSettings | null> {
  const { data } = await supabase
    .from("transaction_settings")
    .select("*")
    .eq("account_id", accountId)
    .maybeSingle();
  if (data) return data as TransactionSettings;
  const { data: created, error } = await supabase
    .from("transaction_settings")
    .insert({ account_id: accountId })
    .select("*")
    .single();
  if (error) return null;
  return created as TransactionSettings;
}

/**
 * Effective config for the account's FIRST (and for now only used)
 * integration. Returns null when none is registered — callers must
 * show "configuración pendiente", never fall back to env credentials
 * (spec §23).
 */
export async function getEffectiveConfig(
  supabase: SupabaseClient,
  accountId: string,
): Promise<{
  integration: TransactionIntegration;
  settings: TransactionSettings | null;
  derived: NonNullable<TransactionIntegration["derived"]>;
} | null> {
  const cached = readCache(accountId);
  let integration: TransactionIntegration | null;
  let settings: TransactionSettings | null;
  let hasSecret: boolean;

  if (cached) {
    integration = cached.integration;
    settings = cached.settings;
    hasSecret = cached.hasSecret;
  } else {
    const { data: integ } = await supabase
      .from("transaction_microsoft_integrations")
      .select("*")
      .eq("account_id", accountId)
      .order("created_at", { ascending: true })
      .limit(1);
    integration = (integ?.[0] as TransactionIntegration) ?? null;

    // Server-only table (RLS: zero client policies) — the caller's
    // user-scoped client would always get RLS-denied here.
    const { count, error: credErr } = await supabaseAdmin()
      .from("transaction_microsoft_credentials")
      .select("id", { count: "exact", head: true })
      .eq("account_id", accountId);
    hasSecret = !credErr && (count ?? 0) > 0;

    settings = await ensureSettings(supabase, accountId);

    cache.set(accountId, {
      integration,
      settings,
      hasSecret,
      fetchedAt: Date.now(),
    });
  }

  if (!integration) return null;

  const days = secretDaysLeft(integration.secret_expires_at);
  const derived: NonNullable<TransactionIntegration["derived"]> = {
    authority: deriveAuthority(integration.tenant_id),
    redirect_uri: deriveRedirectUri(),
    graph_url: MS_GRAPH_URL,
    scopes: deriveScopes(),
    has_secret: hasSecret,
    secret_days_left: days,
    effective_status: computeEffectiveStatus(integration, hasSecret),
  };

  return {
    integration: { ...integration, derived },
    settings,
    derived,
  };
}

/**
 * Decrypt the client secret on demand (spec §29: the backend
 * decrypts credentials only when they are about to be used).
 * Returns null when not configured; throws only on decryption
 * failures (tampered ciphertext / broken key) so callers can
 * surface an integration ERROR instead of a silent fallback.
 */
export async function fetchCredentialSecret(
  _supabase: SupabaseClient,
  accountId: string,
  integrationId: string,
): Promise<string | null> {
  // Server-only table (RLS: zero client policies) — always read via
  // the service client, never the caller's user-scoped client.
  const { data } = await supabaseAdmin()
    .from("transaction_microsoft_credentials")
    .select("secret_encrypted")
    .eq("account_id", accountId)
    .eq("integration_id", integrationId)
    .maybeSingle();
  if (!data?.secret_encrypted) return null;
  if (!isCryptoConfigured()) return null;
  return decryptSecret(data.secret_encrypted);
}
