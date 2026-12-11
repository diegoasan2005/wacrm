// ============================================================
// /api/microsoft/callback — OAuth redirect target (spec §18: this
// exact path). Validates the signed state, binds it to the
// initiator's session, exchanges the code with PKCE, verifies the
// authorized mailbox identity, stores ENCRYPTED tokens, and
// redirects back to the connections tab with ok/error.
// ============================================================

import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { getSiteUrl } from "@/lib/site-url";
import { supabaseAdmin } from "@/lib/transactions/admin-client";
import { fetchCredentialSecret, getEffectiveConfig, MS_GRAPH_URL } from "@/lib/transactions/config";
import { encryptSecret } from "@/lib/transactions/crypto";
import { exchangeAuthorizationCode, verifyState, OAuthConfigError } from "@/lib/transactions/oauth";

const COOKIE_BASE = "tx_oauth";
const CONFIG_URL = "/configuracion-transacciones?tab=correos";

function redirect(result: "ok" | "error", reason?: string) {
  const url = new URL(
    `${CONFIG_URL}&auth=${result}${reason ? `&reason=${encodeURIComponent(reason)}` : ""}`,
    getSiteUrl(),
  );
  const res = NextResponse.redirect(url);
  return res;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const oauthError = url.searchParams.get("error");

    if (oauthError) {
      const res = redirect("error", oauthError === "access_denied" ? "denegado" : "provider");
      return res;
    }
    if (!code || !state) {
      return redirect("error", "faltan_parametros");
    }

    // 1. State: signature + TTL + binding payload.
    let payload;
    try {
      payload = verifyState(state);
    } catch (err) {
      return redirect("error", err instanceof OAuthConfigError ? "estado_invalido" : "estado");
    }

    // 2. Cookie: single-use nonce + PKCE verifier (httpOnly).
    const cookieName = `${COOKIE_BASE}_${payload.connectionId}`;
    const cookieValue = request.headers
      .get("cookie")
      ?.split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(`${cookieName}=`))
      ?.slice(cookieName.length + 1);
    if (!cookieValue) {
      return redirect("error", "sesion_flujo_expirada");
    }
    const [nonce, verifier] = cookieValue.split(".");
    if (nonce !== payload.nonce || !verifier) {
      return redirect("error", "estado_invalido");
    }

    // 3. The authorizing session must be the user who started the
    // flow, in the same account (spec §34).
    const ctx = await getCurrentAccount();
    if (ctx.userId !== payload.userId || ctx.accountId !== payload.accountId) {
      const res = redirect("error", "sesion_distinta");
      res.cookies.set(cookieName, "", { path: "/", maxAge: 0 });
      return res;
    }

    // 4. Exchange + identity check (admin client: tokens table is
    // server-only).
    const admin = supabaseAdmin();
    const effective = await getEffectiveConfig(admin, ctx.accountId);
    if (!effective) {
      return redirect("error", "sin_integracion");
    }
    const clientSecret = await fetchCredentialSecret(admin, ctx.accountId, effective.integration.id);
    if (!clientSecret) {
      return redirect("error", "sin_secreto");
    }

    const tokens = await exchangeAuthorizationCode({
      tenant: effective.integration.tenant_id,
      clientId: effective.integration.client_id,
      clientSecret,
      code,
      verifier,
    });

    // The authorized mailbox must be the registered one.
    const meRes = await fetch(`${MS_GRAPH_URL}/me?$select=id,mail,userPrincipalName`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      cache: "no-store",
    });
    if (!meRes.ok) {
      return redirect("error", "perfil_no_disponible");
    }
    const me = (await meRes.json()) as { id?: string; mail?: string; userPrincipalName?: string };
    const authorizedEmail = (me.mail ?? me.userPrincipalName ?? "").toLowerCase();
    if (!authorizedEmail || authorizedEmail !== payload.email.toLowerCase()) {
      return redirect("error", "cuenta_distinta");
    }

    // 5. Persist encrypted tokens + mark authorized.
    const expiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();
    const { error: tokenErr } = await admin
      .from("transaction_email_tokens")
      .upsert(
        {
          account_id: ctx.accountId,
          connection_id: payload.connectionId,
          access_token_encrypted: encryptSecret(tokens.access_token),
          refresh_token_encrypted: tokens.refresh_token ? encryptSecret(tokens.refresh_token) : null,
          scope: tokens.scope ?? null,
          expires_at: expiresAt,
          key_version: "v1",
        },
        { onConflict: "connection_id" },
      );
    if (tokenErr) {
      console.error("[callback] token persist:", tokenErr);
      return redirect("error", "persistencia");
    }

    const { error: connErr } = await admin
      .from("transaction_email_connections")
      .update({
        auth_status: "AUTHORIZED",
        ms_account_id: me.id ?? null,
        last_error: null,
        retry_count: 0,
        next_sync_at: new Date().toISOString(),
        updated_by: ctx.userId,
      })
      .eq("id", payload.connectionId)
      .eq("account_id", ctx.accountId);
    if (connErr) {
      console.error("[callback] connection update:", connErr);
      return redirect("error", "persistencia");
    }

    const res = redirect("ok");
    res.cookies.set(cookieName, "", { path: "/", maxAge: 0, httpOnly: true });
    return res;
  } catch (err) {
    console.error("[GET /api/microsoft/callback]", err);
    return toErrorResponse(err);
  }
}
