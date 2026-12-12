-- ============================================================
-- 073_transaction_realtime_sync_tables.sql
--
-- Adds transaction_sync_runs and transaction_email_connections to
-- the supabase_realtime publication so the dashboard reacts to sync
-- completions and connection updates EVENT-DRIVEN (no polling):
-- every cron/manual run fires one INSERT + one UPDATE on sync_runs
-- and an UPDATE on the connection row → the dashboard refetches.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'transaction_sync_runs'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE transaction_sync_runs;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'transaction_email_connections'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE transaction_email_connections;
  END IF;
END $$;
