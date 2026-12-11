import { afterEach, describe, expect, it } from "vitest";

import {
  CryptoNotConfiguredError,
  decryptSecret,
  encryptSecret,
  generateEncryptionKey,
  isCryptoConfigured,
} from "./crypto";

const KEY = generateEncryptionKey();

afterEach(() => {
  delete process.env.TRANSACTIONS_ENCRYPTION_KEY;
});

describe("transactions crypto — AES-256-GCM with dedicated key", () => {
  it("refuses to work without the env var", () => {
    expect(isCryptoConfigured()).toBe(false);
    expect(() => encryptSecret("secret")).toThrow(CryptoNotConfiguredError);
  });

  it("refuses malformed keys", () => {
    process.env.TRANSACTIONS_ENCRYPTION_KEY = "tooshort";
    expect(() => encryptSecret("secret")).toThrow(/64 hex/);
  });

  it("round-trips secrets", () => {
    process.env.TRANSACTIONS_ENCRYPTION_KEY = KEY;
    const secret = "ms-client-secret-ABC123~";
    const payload = encryptSecret(secret);
    expect(payload.split(":")[0]).toBe("v1");
    expect(payload).not.toContain(secret);
    expect(decryptSecret(payload)).toBe(secret);
  });

  it("detects tampered ciphertext (authenticated encryption)", () => {
    process.env.TRANSACTIONS_ENCRYPTION_KEY = KEY;
    const payload = encryptSecret("secret");
    const parts = payload.split(":");
    // Flip one hex digit of the ciphertext.
    const flipped = parts[2][0] === "a" ? "b" + parts[2].slice(1) : "a" + parts[2].slice(1);
    expect(() => decryptSecret([parts[0], parts[1], flipped, parts[3]].join(":"))).toThrow();
  });

  it("uses a fresh IV per operation", () => {
    process.env.TRANSACTIONS_ENCRYPTION_KEY = KEY;
    const a = encryptSecret("same");
    const b = encryptSecret("same");
    expect(a).not.toBe(b);
    expect(decryptSecret(a)).toBe("same");
    expect(decryptSecret(b)).toBe("same");
  });

  it("rejects foreign formats and wrong keys", () => {
    process.env.TRANSACTIONS_ENCRYPTION_KEY = KEY;
    expect(() => decryptSecret("a:b")).toThrow(/unrecognised format/);
    // Wrong key → GCM auth failure, not garbage output.
    const payload = encryptSecret("secret");
    process.env.TRANSACTIONS_ENCRYPTION_KEY = generateEncryptionKey();
    expect(() => decryptSecret(payload)).toThrow();
  });
});
