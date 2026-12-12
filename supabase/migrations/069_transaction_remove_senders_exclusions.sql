-- ============================================================
-- 069_transaction_remove_senders_exclusions.sql
--
-- OWNER-REQUESTED REMOVAL (2026-12-12): the mailbox rule already
-- files only bank notifications into the dedicated folder, so the
-- authorized-sender gate and the exclusions layer are unused. This
-- removes them from the schema AND the data:
--
--   DROP TABLE transaction_senders     (authorized senders)
--   DROP TABLE transaction_exclusions  (exclusions layer)
--   ALTER TABLE transaction_settings DROP COLUMN trust_folder_content
--     (the "trust the folder" toggle existed only to skip the sender
--      gate; with the gate removed it has no meaning)
--
-- The engine no longer evaluates senders/exclusions (same commit).
-- Dropping a table automatically drops its triggers and policies.
-- Nothing else references these tables (FKs pointed OUT of them).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

DROP TABLE IF EXISTS transaction_exclusions CASCADE;
DROP TABLE IF EXISTS transaction_senders CASCADE;

ALTER TABLE transaction_settings
  DROP COLUMN IF EXISTS trust_folder_content;
