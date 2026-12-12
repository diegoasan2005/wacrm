-- ============================================================
-- 072_transaction_backfill_names.sql
--
-- Backfills the display snapshots bank_name / bank_account_name for
-- movements created while the sync/reprocess inserts left them NULL
-- (the "Banco / Cuenta" column showed "—"). Resolved from the
-- current master data; later renames won't rewrite them (only NULL
-- rows are filled).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

UPDATE transaction_movements m
SET bank_name = b.name
FROM transaction_banks b
WHERE m.bank_id = b.id
  AND m.bank_name IS NULL;

UPDATE transaction_movements m
SET bank_account_name = a.name
FROM transaction_bank_accounts a
WHERE m.bank_account_id = a.id
  AND m.bank_account_name IS NULL;
