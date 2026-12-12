-- ============================================================
-- 071_transaction_fingerprint_fix.sql
--
-- BUG FIX (validated against real Bancolombia emails, 2026-12-12):
-- the "llave" in these notifications is the DESTINATION account key
-- — identical on every transfer — so using it as the movement
-- reference made every same-day transfer share one fingerprint and
-- the unique index silently dropped all but the first payment of
-- the day. The real per-payment identity (no transfer number exists
-- in these emails) is: account + type + date + TIME + amount.
--
-- Drops the reference-based unique index and recreates it on the
-- true identity columns. Existing rows are NOT touched (each one is
-- an individually valid transfer; missing ones are recovered with
-- the "Reprocesar mensajes en revisión" action).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

DROP INDEX IF EXISTS idx_transaction_movements_fingerprint;

CREATE UNIQUE INDEX IF NOT EXISTS idx_transaction_movements_identity
  ON transaction_movements(account_id, bank_account_id, movement_type, txn_date, txn_time, amount)
  WHERE bank_account_id IS NOT NULL AND txn_date IS NOT NULL AND amount IS NOT NULL;
