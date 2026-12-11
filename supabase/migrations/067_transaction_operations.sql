-- ============================================================
-- 067_transaction_operations.sql — Bank transactions (operations)
--
-- Part 3/3 of the transactions module: the operational layer.
--
--   1. transaction_email_messages   — processed message metadata
--   2. transaction_movements        — bank movements (the money)
--   3. transaction_reconciliations  — total/partial reconciliations
--   4. transaction_sync_runs        — per-execution history
--   5. transaction_audit_log        — module-wide audit trail
--
-- Plus:
--   - notifications.type CHECK extended with the 8 bank events.
--   - transaction_movements added to supabase_realtime.
--   - RPCs: reconcile / cancel reconciliation (transactional cap
--     validation) and a generic audit trigger for the config
--     tables.
--
-- Design notes
--   - Money is NUMERIC(18,2) — never floating point (spec §74).
--   - txn_date/txn_time (effective) are independent from
--     received_at/processed_at; missing effective date stays NULL
--     and the movement is flagged for review — the mailbox receive
--     date is never silently substituted (§74).
--   - Idempotency: unique (account, connection, internet_message_id)
--     on messages; partial unique fingerprint on movements. The
--     engine checks duplicates first; the unique index is the
--     concurrency backstop (spec §75).
--   - Movements are INSERT/DELETE-locked for clients: rows are
--     created exclusively by the sync engine (service role).
--     UPDATE is admin+ (verify / reject / associate).
--   - No cascade may destroy financial history: referenced rows use
--     ON DELETE SET NULL / RESTRICT (spec §72).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- TYPES
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'transaction_processing_status_enum') THEN
    CREATE TYPE transaction_processing_status_enum AS ENUM (
      'PENDING', 'PROCESSED', 'IGNORED', 'EXCLUDED',
      'DUPLICATE', 'REVIEW_REQUIRED', 'ERROR'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'transaction_verification_status_enum') THEN
    CREATE TYPE transaction_verification_status_enum AS ENUM (
      'DETECTED', 'PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'REVERSED'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'transaction_reconciliation_status_enum') THEN
    CREATE TYPE transaction_reconciliation_status_enum AS ENUM (
      'UNRECONCILED', 'SUGGESTED', 'PARTIALLY_RECONCILED', 'RECONCILED', 'CANCELLED'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'transaction_run_status_enum') THEN
    CREATE TYPE transaction_run_status_enum AS ENUM ('RUNNING', 'SUCCESS', 'PARTIAL', 'ERROR');
  END IF;
END $$;

-- ============================================================
-- TRANSACTION_EMAIL_MESSAGES
-- Metadata of every message the engine evaluated. Content is only
-- stored when the account privacy policy allows it (§41/§85).
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_email_messages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  connection_id UUID REFERENCES transaction_email_connections(id) ON DELETE SET NULL,
  run_id UUID,
  message_id TEXT NOT NULL DEFAULT '',
  internet_message_id TEXT NOT NULL DEFAULT '',
  sender_email TEXT,
  sender_name TEXT,
  subject TEXT,
  received_at TIMESTAMPTZ,
  -- Duplicate-notification emails share an internet_message_id per
  -- mailbox but never per account+connection pair.
  result transaction_processing_status_enum NOT NULL DEFAULT 'PENDING',
  reason TEXT,
  bank_id UUID REFERENCES transaction_banks(id) ON DELETE SET NULL,
  bank_account_id UUID REFERENCES transaction_bank_accounts(id) ON DELETE SET NULL,
  template_id UUID REFERENCES transaction_templates(id) ON DELETE SET NULL,
  template_version INTEGER,
  extracted JSONB,
  body_content TEXT,
  body_stored BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_transaction_messages_unique
  ON transaction_email_messages(account_id, connection_id, internet_message_id)
  WHERE connection_id IS NOT NULL AND internet_message_id <> '';
CREATE INDEX IF NOT EXISTS idx_transaction_messages_message_id
  ON transaction_email_messages(account_id, message_id);
CREATE INDEX IF NOT EXISTS idx_transaction_messages_connection_received
  ON transaction_email_messages(connection_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_transaction_messages_result
  ON transaction_email_messages(account_id, result);

ALTER TABLE transaction_email_messages ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_email_messages;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_email_messages
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_MOVEMENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_movements (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- SET NULL: history survives master-data changes (spec §72).
  bank_id UUID REFERENCES transaction_banks(id) ON DELETE SET NULL,
  bank_account_id UUID REFERENCES transaction_bank_accounts(id) ON DELETE SET NULL,
  connection_id UUID REFERENCES transaction_email_connections(id) ON DELETE SET NULL,
  message_id UUID REFERENCES transaction_email_messages(id) ON DELETE SET NULL,
  -- Historical snapshots (a later bank rename must not rewrite facts).
  bank_name TEXT,
  bank_account_name TEXT,
  movement_type TEXT NOT NULL DEFAULT 'NO_IDENTIFICADO' CHECK (movement_type IN (
    'TRANSFERENCIA_RECIBIDA', 'CONSIGNACION_RECIBIDA',
    'TRANSFERENCIA_INTERBANCARIA_RECIBIDA', 'ABONO_RECIBIDO',
    'OTRO_INGRESO', 'REVERSO', 'NO_IDENTIFICADO'
  )),
  amount NUMERIC(18,2) NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'COP',
  -- Effective transaction date/time — NULL stays NULL with a review
  -- flag; never silently replaced by the mailbox receive date.
  txn_date DATE,
  txn_time TIME,
  received_at TIMESTAMPTZ,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payer_name TEXT,
  payer_document TEXT,
  origin_bank TEXT,
  origin_account_masked TEXT,
  reference TEXT,
  auth_number TEXT,
  description TEXT,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  deal_id UUID REFERENCES deals(id) ON DELETE SET NULL,
  -- Three INDEPENDENT state machines (spec §76–§78).
  processing_status transaction_processing_status_enum NOT NULL DEFAULT 'PENDING',
  verification_status transaction_verification_status_enum NOT NULL DEFAULT 'DETECTED',
  reconciliation_status transaction_reconciliation_status_enum NOT NULL DEFAULT 'UNRECONCILED',
  reconciled_amount NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK (reconciled_amount >= 0),
  review_reason TEXT,
  fingerprint TEXT,
  template_id UUID REFERENCES transaction_templates(id) ON DELETE SET NULL,
  template_version INTEGER,
  verified_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  verification_notes TEXT,
  verification_evidence TEXT,
  reversed_by_movement_id UUID REFERENCES transaction_movements(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT transaction_movements_reconciled_non_negative
    CHECK (reconciled_amount <= amount + 0.000001)
);

-- Duplicate backstop: same bank account + type + date + reference
-- cannot register twice, no matter what the engine thinks (§75).
CREATE UNIQUE INDEX IF NOT EXISTS idx_transaction_movements_fingerprint
  ON transaction_movements(account_id, bank_account_id, movement_type, txn_date, reference)
  WHERE bank_account_id IS NOT NULL AND reference IS NOT NULL AND reference <> '';

CREATE INDEX IF NOT EXISTS idx_transaction_movements_account_date
  ON transaction_movements(account_id, txn_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_transaction_movements_account_received
  ON transaction_movements(account_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_transaction_movements_processing
  ON transaction_movements(account_id, processing_status);
CREATE INDEX IF NOT EXISTS idx_transaction_movements_verification
  ON transaction_movements(account_id, verification_status);
CREATE INDEX IF NOT EXISTS idx_transaction_movements_reconciliation
  ON transaction_movements(account_id, reconciliation_status);
CREATE INDEX IF NOT EXISTS idx_transaction_movements_bank_account
  ON transaction_movements(bank_account_id);
CREATE INDEX IF NOT EXISTS idx_transaction_movements_bank
  ON transaction_movements(bank_id);
CREATE INDEX IF NOT EXISTS idx_transaction_movements_connection
  ON transaction_movements(connection_id);
CREATE INDEX IF NOT EXISTS idx_transaction_movements_message
  ON transaction_movements(message_id);
CREATE INDEX IF NOT EXISTS idx_transaction_movements_contact
  ON transaction_movements(contact_id);

ALTER TABLE transaction_movements ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_movements;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_movements
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Clients: read everyone, update admin+ (verify/reject/associate),
-- NEVER insert or delete — the engine owns creation (service role).
DROP POLICY IF EXISTS transaction_movements_select ON transaction_movements;
DROP POLICY IF EXISTS transaction_movements_update ON transaction_movements;
CREATE POLICY transaction_movements_select ON transaction_movements FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY transaction_movements_update ON transaction_movements FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- ============================================================
-- TRANSACTION_RECONCILIATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_reconciliations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  movement_id UUID NOT NULL REFERENCES transaction_movements(id) ON DELETE CASCADE,
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'COP',
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  deal_id UUID REFERENCES deals(id) ON DELETE SET NULL,
  related_type TEXT,
  related_id TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CANCELLED')),
  cancelled_at TIMESTAMPTZ,
  cancelled_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transaction_reconciliations_movement
  ON transaction_reconciliations(movement_id, status);
CREATE INDEX IF NOT EXISTS idx_transaction_reconciliations_account
  ON transaction_reconciliations(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transaction_reconciliations_contact
  ON transaction_reconciliations(contact_id);

ALTER TABLE transaction_reconciliations ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_reconciliations;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_reconciliations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_SYNC_RUNS (per-execution history — spec §54)
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_sync_runs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  connection_id UUID REFERENCES transaction_email_connections(id) ON DELETE SET NULL,
  run_type TEXT NOT NULL DEFAULT 'AUTO' CHECK (run_type IN ('AUTO', 'MANUAL', 'REPROCESS')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  duration_ms INTEGER,
  status transaction_run_status_enum NOT NULL DEFAULT 'RUNNING',
  messages_consulted INTEGER NOT NULL DEFAULT 0,
  candidates INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  ignored INTEGER NOT NULL DEFAULT 0,
  excluded INTEGER NOT NULL DEFAULT 0,
  movements_created INTEGER NOT NULL DEFAULT 0,
  duplicates_confirmed INTEGER NOT NULL DEFAULT 0,
  possible_duplicates INTEGER NOT NULL DEFAULT 0,
  review_required INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  next_sync_at TIMESTAMPTZ,
  result_description TEXT,
  -- Structured per-message failures — never body content, never
  -- tokens (§53/§54).
  error_detail JSONB,
  triggered_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_transaction_sync_runs_account
  ON transaction_sync_runs(account_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_transaction_sync_runs_connection
  ON transaction_sync_runs(connection_id, started_at DESC);

ALTER TABLE transaction_sync_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS transaction_sync_runs_select ON transaction_sync_runs;
CREATE POLICY transaction_sync_runs_select ON transaction_sync_runs FOR SELECT
  USING (is_account_member(account_id));

-- ============================================================
-- TRANSACTION_AUDIT_LOG (module-wide — spec §88)
-- Written by the generic audit trigger + the API layer.
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_audit_log (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id UUID,
  correlation_id TEXT,
  old_values JSONB,
  new_values JSONB,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transaction_audit_log_account
  ON transaction_audit_log(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transaction_audit_log_entity
  ON transaction_audit_log(entity, entity_id);

ALTER TABLE transaction_audit_log ENABLE ROW LEVEL SECURITY;

-- Clients read admin+; writes come from the SECURITY DEFINER
-- trigger / service-role engine only.
DROP POLICY IF EXISTS transaction_audit_log_select ON transaction_audit_log;
CREATE POLICY transaction_audit_log_select ON transaction_audit_log FOR SELECT
  USING (is_account_member(account_id, 'admin'));

-- ============================================================
-- GENERIC AUDIT TRIGGER for config tables
-- Strips credential columns; stores old/new JSONB snapshots.
-- ============================================================
CREATE OR REPLACE FUNCTION transaction_write_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old JSONB;
  v_new JSONB;
BEGIN
  v_old := CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN to_jsonb(OLD) END;
  v_new := CASE WHEN TG_OP IN ('INSERT','UPDATE') THEN to_jsonb(NEW) END;

  -- Never store secret material in the audit trail (§88).
  IF v_old IS NOT NULL THEN
    v_old := v_old - 'secret_encrypted' - 'access_token_encrypted' - 'refresh_token_encrypted';
  END IF;
  IF v_new IS NOT NULL THEN
    v_new := v_new - 'secret_encrypted' - 'access_token_encrypted' - 'refresh_token_encrypted';
  END IF;

  INSERT INTO transaction_audit_log
    (account_id, user_id, action, entity, entity_id, old_values, new_values)
  VALUES (
    COALESCE(v_new->>'account_id', v_old->>'account_id')::uuid,
    auth.uid(),
    lower(TG_OP),
    TG_TABLE_NAME,
    COALESCE((v_new->>'id')::uuid, (v_old->>'id')::uuid),
    v_old,
    v_new
  );
  RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
  -- Audit must never break the operation it observes.
  RAISE WARNING 'transaction audit failed for % %: %', TG_TABLE_NAME, TG_OP, SQLERRM;
  RETURN COALESCE(NEW, OLD);
END;
$$;

ALTER FUNCTION transaction_write_audit() OWNER TO postgres;
REVOKE ALL ON FUNCTION transaction_write_audit() FROM PUBLIC;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'transaction_microsoft_integrations',
    'transaction_microsoft_credentials',
    'transaction_banks',
    'transaction_bank_accounts',
    'transaction_email_connections',
    'transaction_senders',
    'transaction_filter_groups',
    'transaction_filter_rules',
    'transaction_exclusions',
    'transaction_extraction_rules',
    'transaction_templates',
    'transaction_config_versions',
    'transaction_settings'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS transaction_audit ON %I', t);
    EXECUTE format(
      'CREATE TRIGGER transaction_audit AFTER INSERT OR UPDATE OR DELETE ON %I
         FOR EACH ROW EXECUTE FUNCTION transaction_write_audit()', t);
  END LOOP;
END $$;

-- ============================================================
-- NOTIFICATIONS: extend the type CHECK with bank events (§87)
-- ============================================================
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN (
    'conversation_assigned',
    'bank_movement_detected',
    'bank_movement_verified',
    'bank_movement_reconciled',
    'bank_movement_reversed',
    'bank_sync_failed',
    'bank_connection_requires_reconnection',
    'microsoft_secret_expiring',
    'microsoft_secret_expired'
  ));

-- ============================================================
-- RPC — reconcile_transaction_movement
-- Total or partial reconciliation with transactional cap
-- validation: active reconciliations can never exceed the
-- movement amount, even under concurrency (§82). Row-locking the
-- movement serializes concurrent reconciles.
-- ============================================================
CREATE OR REPLACE FUNCTION reconcile_transaction_movement(
  p_movement_id UUID,
  p_amount NUMERIC,
  p_contact_id UUID DEFAULT NULL,
  p_deal_id UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
) RETURNS transaction_movements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account_id UUID;
  v_active_sum NUMERIC(18,2);
  v_movement transaction_movements;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Reconciliation amount must be positive' USING ERRCODE = '22023';
  END IF;

  -- Caller must be an admin+ member of the movement's account.
  SELECT account_id INTO v_account_id FROM transaction_movements
  WHERE id = p_movement_id;
  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'Movement not found' USING ERRCODE = '22023';
  END IF;
  IF NOT is_account_member(v_account_id, 'admin') THEN
    RAISE EXCEPTION 'Only administrators can reconcile movements' USING ERRCODE = '42501';
  END IF;

  -- Serialize concurrent reconciles of the same movement.
  SELECT * INTO v_movement FROM transaction_movements
  WHERE id = p_movement_id FOR UPDATE;
  IF v_movement.reconciliation_status = 'CANCELLED' THEN
    RAISE EXCEPTION 'Movement reconciliation was cancelled' USING ERRCODE = '22023';
  END IF;
  IF v_movement.verification_status <> 'VERIFIED' THEN
    RAISE EXCEPTION 'Only verified movements can be reconciled' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_active_sum
  FROM transaction_reconciliations
  WHERE movement_id = p_movement_id AND status = 'ACTIVE';

  IF v_active_sum + p_amount > v_movement.amount + 0.000001 THEN
    RAISE EXCEPTION 'Reconciliation exceeds the available movement amount'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO transaction_reconciliations
    (account_id, movement_id, amount, currency, contact_id, deal_id, notes, created_by)
  VALUES
    (v_account_id, p_movement_id, p_amount, v_movement.currency, p_contact_id, p_deal_id, p_notes, auth.uid());

  UPDATE transaction_movements SET
    reconciled_amount = v_active_sum + p_amount,
    reconciliation_status = CASE
      WHEN v_active_sum + p_amount >= v_movement.amount - 0.000001 THEN 'RECONCILED'
      ELSE 'PARTIALLY_RECONCILED'
    END
  WHERE id = p_movement_id
  RETURNING * INTO v_movement;

  RETURN v_movement;
END;
$$;

ALTER FUNCTION reconcile_transaction_movement(UUID, NUMERIC, UUID, UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION reconcile_transaction_movement(UUID, NUMERIC, UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION reconcile_transaction_movement(UUID, NUMERIC, UUID, UUID, TEXT) TO authenticated;

-- ============================================================
-- RPC — cancel_transaction_reconciliation
-- Annulling returns the freed amount to the movement and
-- recomputes its reconciliation status.
-- ============================================================
CREATE OR REPLACE FUNCTION cancel_transaction_reconciliation(
  p_reconciliation_id UUID
) RETURNS transaction_movements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account_id UUID;
  v_movement_id UUID;
  v_active_sum NUMERIC(18,2);
  v_amount NUMERIC(18,2);
  v_movement transaction_movements;
BEGIN
  SELECT account_id, movement_id, amount INTO v_account_id, v_movement_id, v_amount
  FROM transaction_reconciliations
  WHERE id = p_reconciliation_id AND status = 'ACTIVE';
  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'Reconciliation not found or already cancelled' USING ERRCODE = '22023';
  END IF;
  IF NOT is_account_member(v_account_id, 'admin') THEN
    RAISE EXCEPTION 'Only administrators can cancel reconciliations' USING ERRCODE = '42501';
  END IF;

  UPDATE transaction_reconciliations SET
    status = 'CANCELLED',
    cancelled_at = NOW(),
    cancelled_by = auth.uid()
  WHERE id = p_reconciliation_id;

  SELECT * INTO v_movement FROM transaction_movements
  WHERE id = v_movement_id FOR UPDATE;

  SELECT COALESCE(SUM(amount), 0) INTO v_active_sum
  FROM transaction_reconciliations
  WHERE movement_id = v_movement_id AND status = 'ACTIVE';

  UPDATE transaction_movements SET
    reconciled_amount = v_active_sum,
    reconciliation_status = CASE
      WHEN v_active_sum <= 0.000001 THEN 'UNRECONCILED'
      WHEN v_active_sum >= v_movement.amount - 0.000001 THEN 'RECONCILED'
      ELSE 'PARTIALLY_RECONCILED'
    END
  WHERE id = v_movement_id
  RETURNING * INTO v_movement;

  RETURN v_movement;
END;
$$;

ALTER FUNCTION cancel_transaction_reconciliation(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION cancel_transaction_reconciliation(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cancel_transaction_reconciliation(UUID) TO authenticated;

-- ============================================================
-- REALTIME — live dashboard updates
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'transaction_movements'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE transaction_movements;
  END IF;
END $$;
