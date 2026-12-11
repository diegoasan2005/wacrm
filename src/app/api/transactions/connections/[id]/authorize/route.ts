// ============================================================
// /api/transactions/connections/[id]/authorize — start the OAuth
// delegated flow (spec §34). Returns the Microsoft authorize URL;
// the PKCE verifier + state nonce ride a short-lived httpOnly
// cookie scoped to this connection. The browser then navigates to
// the URL; Microsoft returns to /api/microsoft/callback.
// ============================================================

import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { deriveRedirectUri, fetchCredentialSecret, getEffectiveConfig } from "@/lib/transactions/config";
import { buildAuthorizeUrl, createPkce, createState } from "@/lib/transactions/oauth";

const COOKIE_BASE = "tx_oauth";
const COOKIE_MAX_AGE_S = 10 * 60;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await requireTx("config");

    const effective = await getEffectiveConfig(ctx.supabase, ctx.accountId);
    if (!effective || !effective.integration.is_active) {
      return NextResponse.json(
        { error: "La integración Microsoft Graph no está activa" },
        { status: 409 },
      );
    }
    if (!effective.derived.has_secret) {
      return NextResponse.json({ error: "Falta el Client Secret de la integración" }, { status: 409 });
    }
    const secret = await fetchCredentialSecret(ctx.supabase, ctx.accountId, effective.integration.id);
    if (!secret) {
      return NextResponse.json({ error: "No se pudo recuperar el Client Secret" }, { status: 500 });
    }

    const { data: connection } = await ctx.supabase
      .from("transaction_email_connections")
      .select("id, email")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (!connection) {
      return NextResponse.json({ error: "Conexión no encontrada" }, { status: 404 });
    }

    const redirectUri = deriveRedirectUri();
    if (redirectUri.startsWith("http://")) {
      return NextResponse.json(
        { error: "La URI de redirección debe ser HTTPS en este ambiente" },
        { status: 409 },
      );
    }

    const pkce = createPkce();
    const { state, nonce } = createState({
      accountId: ctx.accountId,
      userId: ctx.userId,
      connectionId: connection.id,
      email: connection.email,
    });

    const authorizeUrl = buildAuthorizeUrl({
      clientId: effective.integration.client_id,
      tenant: effective.integration.tenant_id,
      challenge: pkce.challenge,
      state,
      loginHint: connection.email,
    });

    const res = NextResponse.json({ authorize_url: authorizeUrl });
    // HttpOnly + Secure + SameSite=Lax — Microsoft's redirect back is
    // a top-level GET navigation, which Lax cookies do carry.
    res.cookies.set(`${COOKIE_BASE}_${id}`, `${nonce}.${pkce.verifier}`, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: COOKIE_MAX_AGE_S,
    });
    return res;
  } catch (err) {
    return toErrorResponse(err);
  }
}
