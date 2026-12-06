import { describe, expect, it } from "vitest";

import { hashInviteTokenBrowser } from "./invite-hash";
import { hashInviteToken } from "./invitations";

// Node >= 20 exposes WebCrypto as the `crypto` global, so the
// "browser" implementation runs unmodified in the node test env.

describe("hashInviteTokenBrowser", () => {
  it("matches the server-side hashInviteToken digest exactly", async () => {
    // The signup trigger looks the metadata hash up by equality
    // against account_invitations.token_hash — any divergence
    // between the WebCrypto and node:crypto implementations would
    // silently break invite binding for every new sign-up.
    const token = "invite-token-abc";
    await expect(hashInviteTokenBrowser(token)).resolves.toBe(
      hashInviteToken(token),
    );
  });

  it("returns the known SHA-256 hex fixture", async () => {
    await expect(hashInviteTokenBrowser("invite-token-abc")).resolves.toBe(
      "51481b404112f61a4e1171ff116d52068c429737863181bef089df7cb607352f",
    );
  });

  it("is deterministic and input-sensitive", async () => {
    const a = await hashInviteTokenBrowser("same");
    expect(await hashInviteTokenBrowser("same")).toBe(a);
    expect(await hashInviteTokenBrowser("other")).not.toBe(a);
  });
});
