// ============================================================
// Browser-side SHA-256 of an invite token.
//
// The signup page is a client component, so node:crypto (backing
// hashInviteToken in invitations.ts) is not available there. The
// token is hashed with WebCrypto instead — the plaintext token only
// ever exists in the invite URL; the sign-up request carries just
// this digest as user metadata (`invite_token_hash`), which the 062
// signup trigger matches against account_invitations.token_hash.
// ============================================================

/**
 * SHA-256 of `token` as lowercase hex, via WebCrypto. Byte-for-byte
 * identical to `hashInviteToken` on the server — the signup trigger
 * looks the value up by equality, so the two must never diverge.
 */
export async function hashInviteTokenBrowser(token: string): Promise<string> {
  const data = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
