-- ============================================================
-- 068_transaction_trust_folder.sql — "Confiar en la carpeta"
--
-- Adds transaction_settings.trust_folder_content: when TRUE, the
-- engine skips the authorized-sender gate for that account and
-- processes every candidate email found in the SELECTED FOLDER.
-- For owners whose mailbox rule already routes only bank
-- notifications into the dedicated folder (the Hotmail rule IS the
-- filter) — their explicit request; OFF by default so the
-- anti-phishing sender gate (spec §39) stays the default posture.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE transaction_settings
  ADD COLUMN IF NOT EXISTS trust_folder_content BOOLEAN NOT NULL DEFAULT false;
