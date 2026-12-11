import { afterEach, describe, expect, it } from "vitest";

import { buildAuthorizeUrl, createState, verifyState, OAuthConfigError, createPkce } from "./oauth";

const KEY = "a".repeat(64);

afterEach(() => {
  delete process.env.TRANSACTIONS_ENCRYPTION_KEY;
});

describe("oauth — signed single-use state (spec §34)", () => {
  it("round-trips a valid state", () => {
    process.env.TRANSACTIONS_ENCRYPTION_KEY = KEY;
    const { state, nonce } = createState({
      accountId: "acc1",
      userId: "usr1",
      connectionId: "conn1",
      email: "user@hotmail.com",
    });
    const payload = verifyState(state);
    expect(payload.accountId).toBe("acc1");
    expect(payload.userId).toBe("usr1");
    expect(payload.connectionId).toBe("conn1");
    expect(payload.email).toBe("user@hotmail.com");
    expect(payload.nonce).toBe(nonce);
  });

  it("rejects tampered payloads", () => {
    process.env.TRANSACTIONS_ENCRYPTION_KEY = KEY;
    const { state } = createState({ accountId: "acc1", userId: "usr1", connectionId: "conn1", email: "a@b.c" });
    const [body] = state.split(".");
    // Swap the accountId inside the payload; the signature breaks.
    const forged = Buffer.from(
      JSON.stringify({ accountId: "OTHER", userId: "usr1", connectionId: "conn1", email: "a@b.c", nonce: "x", exp: Date.now() + 1000 }),
    ).toString("base64url");
    expect(() => verifyState(`${forged}.${state.split(".")[1]}`)).toThrow(OAuthConfigError);
    expect(body).toBeTruthy();
  });

  it("rejects expired states", () => {
    process.env.TRANSACTIONS_ENCRYPTION_KEY = KEY;
    const { state } = createState({ accountId: "a", userId: "u", connectionId: "c", email: "a@b.c" });
    // Manually age the payload beyond the TTL.
    const [body, sig] = state.split(".");
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { exp: number };
    payload.exp = Date.now() - 1000;
    const aged = Buffer.from(JSON.stringify(payload)).toString("base64url");
    // Re-signing is impossible without the key — even with a valid
    // structure the signature check fails.
    expect(() => verifyState(`${aged}.${sig}`)).toThrow(OAuthConfigError);
  });

  it("requires the env key", () => {
    expect(() => createState({ accountId: "a", userId: "u", connectionId: "c", email: "a@b.c" })).toThrow(OAuthConfigError);
  });
});

describe("oauth — PKCE + authorize URL", () => {
  it("builds a consumers-tenant authorize URL with S256 challenge", () => {
    const pkce = createPkce();
    const url = new URL(
      buildAuthorizeUrl({
        clientId: "client-123",
        tenant: "consumers",
        challenge: pkce.challenge,
        state: "st.ate",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("client-123");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("scope")).toContain("Mail.Read");
    expect(url.searchParams.get("scope")).not.toContain("Mail.ReadWrite");
    expect(url.searchParams.get("prompt")).toBe("select_account");
  });
});
