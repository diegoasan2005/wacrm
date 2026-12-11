// /api/transactions/connections/[id]/folders — list mailbox folders
// after authorization (spec §35) so the user can confirm the
// default folder or pick another. Read-only; folders are never
// created or renamed here.
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { supabaseAdmin } from "@/lib/transactions/admin-client";
import { fetchCredentialSecret, getEffectiveConfig } from "@/lib/transactions/config";
import { decryptSecret, encryptSecret } from "@/lib/transactions/crypto";
import { listMailFolders } from "@/lib/transactions/graph";
import { refreshAccessToken } from "@/lib/transactions/oauth";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await requireTx("config");

    const { data: connection } = await ctx.supabase
      .from("transaction_email_connections")
      .select("id, email")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (!connection) {
      return NextResponse.json({ error: "Conexión no encontrada" }, { status: 404 });
    }

    const effective = await getEffectiveConfig(ctx.supabase, ctx.accountId);
    if (!effective) {
      return NextResponse.json({ error: "No hay integración configurada" }, { status: 409 });
    }
    const clientSecret = await fetchCredentialSecret(ctx.supabase, ctx.accountId, effective.integration.id);
    if (!clientSecret) {
      return NextResponse.json({ error: "Falta el Client Secret" }, { status: 409 });
    }

    // Fresh access token for the LISTING call (refresh on demand —
    // this never touches the sync cursor).
    const admin = supabaseAdmin();
    const { data: tokenRow } = await admin
      .from("transaction_email_tokens")
      .select("access_token_encrypted, refresh_token_encrypted, expires_at")
      .eq("connection_id", id)
      .maybeSingle();
    if (!tokenRow?.access_token_encrypted) {
      return NextResponse.json(
        { error: "La cuenta aún no está autorizada — usa Conectar cuenta" },
        { status: 409 },
      );
    }

    let accessToken = decryptSecret(tokenRow.access_token_encrypted);
    const expiresAt = tokenRow.expires_at ? new Date(tokenRow.expires_at).getTime() : 0;
    if (expiresAt - Date.now() <= 120_000) {
      const refreshToken = tokenRow.refresh_token_encrypted
        ? decryptSecret(tokenRow.refresh_token_encrypted)
        : null;
      if (!refreshToken) {
        return NextResponse.json({ error: "La autorización expiró — reconecta la cuenta" }, { status: 409 });
      }
      const fresh = await refreshAccessToken({
        tenant: effective.integration.tenant_id,
        clientId: effective.integration.client_id,
        clientSecret,
        refreshToken,
      });
      accessToken = fresh.access_token;
      await admin
        .from("transaction_email_tokens")
        .update({
          access_token_encrypted: encryptSecret(fresh.access_token),
          refresh_token_encrypted: fresh.refresh_token ? encryptSecret(fresh.refresh_token) : tokenRow.refresh_token_encrypted,
          expires_at: new Date(Date.now() + fresh.expires_in * 1000).toISOString(),
        })
        .eq("connection_id", id);
    }

    const folders = await listMailFolders(accessToken);
    return NextResponse.json({ folders });
  } catch (err) {
    console.error("[GET connection folders]", err);
    return toErrorResponse(err);
  }
}
