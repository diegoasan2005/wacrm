// ============================================================
// Microsoft OAuth 2.0 — Authorization Code Flow with PKCE
// (delegated, personal accounts via the `consumers` tenant).
//
// No external dependency: Microsoft's identity platform is
// consumed with plain fetch, the same discipline as the existing
// Meta/WhatsApp client. What this module owns:
//
//   - Signed, single-use, short-lived `state` (HMAC-SHA256 over a
//     payload that binds accountId + userId + connection + nonce).
//   - PKCE (S256) — the verifier rides an httpOnly cookie scoped
//     to the callback, never a URL or the database.
//   - Token exchange + refresh against the token endpoint.
//   - Tenant validation — only login.microsoftonline.com and
//     graph.microsoft.com are ever called (SSRF guard, §84).
//
// The Client Secret is injected by the caller (API route) after
// decrypting it with fetchCredentialSecret(); this module never
// touches the database or the key itself.
// ============================================================

import crypto from "crypto";
import { MS_LOGIN_BASE, deriveRedirectUri, deriveScopes } from "./config";

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export class OAuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthConfigError";
  }
}

// ------------------------------------------------------------
// Signed state
// ------------------------------------------------------------

export interface OAuthStatePayload {
  accountId: string;
  userId: string;
  connectionId: string;
  email: string;
  nonce: string;
  exp: number;
}

function stateKey(): Buffer {
  const raw = process.env.TRANSACTIONS_ENCRYPTION_KEY?.trim();
  if (!raw) throw new OAuthConfigError("TRANSACTIONS_ENCRYPTION_KEY no está configurada");
  // Domain-separated key: same env var, different derived material —
  // state signatures cannot be confused with ciphertext keys.
  return crypto.createHash("sha256").update(`transactions-oauth-state:${raw}`).digest();
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

export function createState(
  payload: Omit<OAuthStatePayload, "nonce" | "exp">,
): { state: string; nonce: string } {
  const nonce = crypto.randomBytes(16).toString("hex");
  const full: OAuthStatePayload = {
    ...payload,
    nonce,
    exp: Date.now() + STATE_TTL_MS,
  };
  const body = b64url(Buffer.from(JSON.stringify(full), "utf8"));
  const sig = b64url(crypto.createHmac("sha256", stateKey()).update(body).digest());
  return { state: `${body}.${sig}`, nonce };
}

export function verifyState(state: string): OAuthStatePayload {
  const [body, sig] = state.split(".");
  if (!body || !sig) throw new OAuthConfigError("Estado OAuth inválido");
  const expected = crypto.createHmac("sha256", stateKey()).update(body).digest();
  const supplied = Buffer.from(sig, "base64url");
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    throw new OAuthConfigError("Estado OAuth inválido (firma)");
  }
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as OAuthStatePayload;
  if (typeof payload.exp !== "number" || payload.exp < Date.now()) {
    throw new OAuthConfigError("La autorización expiró — vuelve a intentar conectar la cuenta");
  }
  return payload;
}

// ------------------------------------------------------------
// PKCE
// ------------------------------------------------------------

export interface PkcePair {
  verifier: string;
  challenge: string;
}

export function createPkce(): PkcePair {
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

// ------------------------------------------------------------
// Endpoints
// ------------------------------------------------------------

export function buildAuthorizeUrl(params: {
  clientId: string;
  tenant: string;
  challenge: string;
  state: string;
  loginHint?: string;
}): string {
  const url = new URL(`${MS_LOGIN_BASE}/${params.tenant}/oauth2/v2.0/authorize`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", deriveRedirectUri());
  url.searchParams.set("scope", deriveScopes().join(" "));
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  // The mailbox owner must pick their own account; without this a
  // silent SSO with the WRONG personal account would authorize the
  // wrong mailbox.
  url.searchParams.set("prompt", "select_account");
  if (params.loginHint) url.searchParams.set("login_hint", params.loginHint);
  return url.toString();
}

export interface TokenSet {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}

interface TokenErrorResponse {
  error?: string;
  error_description?: string;
}

async function tokenRequest(
  tenant: string,
  body: URLSearchParams,
): Promise<TokenSet> {
  let res: Response;
  try {
    res = await fetch(`${MS_LOGIN_BASE}/${tenant}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      cache: "no-store",
    });
  } catch {
    throw new OAuthConfigError("No se pudo contactar a Microsoft — revisa la conectividad");
  }
  const json = (await res.json().catch(() => ({}))) as TokenSet & TokenErrorResponse;
  if (!res.ok) {
    throw new OAuthConfigError(
      `Microsoft rechazó la operación: ${json.error ?? res.status} — ${
        json.error_description ?? "verifica Client ID, secreto y URI de redirección"
      }`,
    );
  }
  if (!json.access_token) throw new OAuthConfigError("Microsoft no devolvió un access token");
  return json;
}

export function exchangeAuthorizationCode(params: {
  tenant: string;
  clientId: string;
  clientSecret: string;
  code: string;
  verifier: string;
}): Promise<TokenSet> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: params.clientId,
    client_secret: params.clientSecret,
    code: params.code,
    redirect_uri: deriveRedirectUri(),
    code_verifier: params.verifier,
  });
  return tokenRequest(params.tenant, body);
}

export function refreshAccessToken(params: {
  tenant: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<TokenSet> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: params.clientId,
    client_secret: params.clientSecret,
    refresh_token: params.refreshToken,
    scope: deriveScopes().join(" "),
  });
  return tokenRequest(params.tenant, body);
}
