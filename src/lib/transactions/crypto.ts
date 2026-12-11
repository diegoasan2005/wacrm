// ============================================================
// Transactions secret encryption — AES-256-GCM with the DEDICATED
// module key (TRANSACTIONS_ENCRYPTION_KEY).
//
// Deliberately NOT `@/lib/whatsapp/encryption`: the WhatsApp key
// and this module protect different secrets for different
// integration surfaces, so a compromise of one must not open the
// other (key separation, spec §28). Same algorithm family and
// NIST parameters, different key material from a different env
// var. The master key lives in the deployment environment only —
// never in the database that stores the ciphertexts.
//
// Format (versioned for future key rotation):
//   v1:<iv-hex>:<ciphertext-hex>:<authTag-hex>
//
// Key handling:
//   - 64 hex chars = 32 bytes (AES-256).
//   - Missing key → isCryptoConfigured() false; encrypt/decrypt
//     throw CryptoNotConfiguredError so API routes can surface a
//     clear "cifrado no configurado" state instead of a 500.
//   - Random 12-byte IV per operation; 16-byte auth tag; any
//     tampering fails the decrypt hard.
// ============================================================

import crypto from "crypto";

const GCM_IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const KEY_VERSION = "v1";

export class CryptoNotConfiguredError extends Error {
  constructor() {
    super(
      "TRANSACTIONS_ENCRYPTION_KEY is not configured — set a 64-char hex key to store Microsoft credentials",
    );
    this.name = "CryptoNotConfiguredError";
  }
}

function getKey(): Buffer {
  const raw = process.env.TRANSACTIONS_ENCRYPTION_KEY?.trim();
  if (!raw) throw new CryptoNotConfiguredError();
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error(
      "TRANSACTIONS_ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes)",
    );
  }
  return Buffer.from(raw, "hex");
}

/** Cheap env check for UI/UX guards — does not validate the key format. */
export function isCryptoConfigured(): boolean {
  return !!process.env.TRANSACTIONS_ENCRYPTION_KEY?.trim();
}

/** Generate a fresh key for .env (deployment helper, not used at runtime). */
export function generateEncryptionKey(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function encryptSecret(plaintext: string): string {
  const key = getKey();
  const iv = crypto.randomBytes(GCM_IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  let encrypted = cipher.update(plaintext, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag();
  return `${KEY_VERSION}:${iv.toString("hex")}:${encrypted}:${authTag.toString("hex")}`;
}

export function decryptSecret(payload: string): string {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== KEY_VERSION) {
    throw new Error(
      `Encrypted secret has unrecognised format (expected ${KEY_VERSION}:iv:ct:tag)`,
    );
  }
  const key = getKey();
  const iv = Buffer.from(parts[1], "hex");
  if (iv.length !== GCM_IV_LENGTH) {
    throw new Error(`Encrypted secret has unexpected IV length ${iv.length}`);
  }
  const authTag = Buffer.from(parts[3], "hex");
  if (authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error(
      `Encrypted secret has unexpected auth-tag length ${authTag.length}`,
    );
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(parts[2], "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}
