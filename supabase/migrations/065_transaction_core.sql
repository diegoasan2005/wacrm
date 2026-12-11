-- ============================================================
-- 065_transaction_core.sql — Bank transactions module (core)
--
-- Part 1/3 of the transactions module (spec: docs/propuesta-
-- modulo-transacciones.md). Creates the configuration layer:
--
--   1. transaction_settings            — per-account processing config
--   2. transaction_microsoft_integrations — Microsoft Entra ID app
--   3. transaction_microsoft_credentials  — encrypted client secret
--   4. transaction_banks               — bank entities
--   5. transaction_bank_accounts       — bank accounts
--   6. transaction_email_connections   — Hotmail/Outlook OAuth connections
--   7. transaction_email_tokens        — encrypted OAuth tokens
--   8. transaction_bank_account_emails — N:M bank account ↔ mailbox
--
-- Design notes
--   - Multi-tenant: every table carries account_id + RLS via the
--     shared is_account_member() helper (017).
--   - Secrets NEVER live in plain text: client secret and OAuth
--     tokens are AES-256-GCM ciphertext produced server-side with
--     the dedicated TRANSACTIONS_ENCRYPTION_KEY env var. Their
--     tables have RLS enabled with NO client policies and all
--     privileges revoked from anon/authenticated — only the
--     service role (background engine) touches them.
--   - Redirect URI, Authority, Graph URL and scopes are NOT stored:
--     they are derived server-side from NEXT_PUBLIC_SITE_URL and
--     the tenant (hybrid config model).
--   - Nothing is seeded here: the initial integration values are
--     loaded per account via the "Cargar datos iniciales" UI
--     action (multi-tenant project — no cross-account seeding).
--   - Non-destructive: only CREATE IF NOT EXISTS / ADD COLUMN IF
--     NOT EXISTS / named DROP POLICY IF EXISTS.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ============================================================
-- TYPES
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'transaction_integration_status_enum') THEN
    CREATE TYPE transaction_integration_status_enum AS ENUM (
      'NOT_CONFIGURED', 'PENDING_VALIDATION', 'ACTIVE',
      'INVALID_CONFIGURATION', 'SECRET_EXPIRING', 'SECRET_EXPIRED',
      'DISABLED', 'ERROR'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'transaction_bank_account_type_enum') THEN
    CREATE TYPE transaction_bank_account_type_enum AS ENUM (
      'AHORROS', 'CORRIENTE', 'BILLETERA_DIGITAL', 'DEPOSITO_ELECTRONICO', 'OTRO'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'transaction_connection_auth_enum') THEN
    CREATE TYPE transaction_connection_auth_enum AS ENUM (
      'NOT_AUTHORIZED', 'PENDING', 'AUTHORIZED',
      'RECONNECT_REQUIRED', 'ERROR', 'DISCONNECTED'
    );
  END IF;
END $$;

-- ============================================================
-- TRANSACTION_SETTINGS (one row per account)
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_settings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  processing_enabled BOOLEAN NOT NULL DEFAULT false,
  auto_sync_enabled BOOLEAN NOT NULL DEFAULT true,
  timezone TEXT NOT NULL DEFAULT 'America/Bogota',
  currency TEXT NOT NULL DEFAULT 'COP',
  import_from_date DATE,
  max_messages_per_run INTEGER NOT NULL DEFAULT 200 CHECK (max_messages_per_run BETWEEN 1 AND 5000),
  max_retries INTEGER NOT NULL DEFAULT 3 CHECK (max_retries BETWEEN 0 AND 20),
  max_run_minutes INTEGER NOT NULL DEFAULT 10 CHECK (max_run_minutes BETWEEN 1 AND 120),
  -- Privacy policies (spec §41/§85): excluded mail content is NEVER
  -- stored; candidate body storage stays off until explicitly enabled.
  store_excluded_content BOOLEAN NOT NULL DEFAULT false,
  store_candidate_content BOOLEAN NOT NULL DEFAULT false,
  strict_mode BOOLEAN NOT NULL DEFAULT true,
  duplicate_policy TEXT NOT NULL DEFAULT 'REVIEW' CHECK (duplicate_policy IN ('REVIEW', 'SKIP')),
  unidentified_policy TEXT NOT NULL DEFAULT 'REVIEW' CHECK (unidentified_policy IN ('REVIEW', 'IGNORE')),
  incomplete_policy TEXT NOT NULL DEFAULT 'REVIEW' CHECK (incomplete_policy IN ('REVIEW', 'IGNORE')),
  notifications_enabled BOOLEAN NOT NULL DEFAULT true,
  auto_verify BOOLEAN NOT NULL DEFAULT false,
  auto_reconcile BOOLEAN NOT NULL DEFAULT false,
  retention_days INTEGER CHECK (retention_days IS NULL OR retention_days >= 30),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE transaction_settings ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_settings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_MICROSOFT_INTEGRATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_microsoft_integrations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  description TEXT,
  client_id TEXT NOT NULL DEFAULT '' CHECK (client_id = '' OR client_id ~* '^[0-9a-f-]{36}$'),
  object_id TEXT NOT NULL DEFAULT '' CHECK (object_id = '' OR object_id ~* '^[0-9a-f-]{36}$'),
  directory_id TEXT NOT NULL DEFAULT '' CHECK (directory_id = '' OR directory_id ~* '^[0-9a-f-]{36}$'),
  -- Auth tenant: consumers | organizations | common | a directory UUID.
  tenant_id TEXT NOT NULL DEFAULT 'consumers' CHECK (
    tenant_id IN ('consumers', 'organizations', 'common')
    OR tenant_id ~* '^[0-9a-f-]{36}$'
  ),
  -- Metadata of the CURRENT credential (the secret value lives in
  -- transaction_microsoft_credentials, encrypted).
  secret_id TEXT NOT NULL DEFAULT '',
  secret_description TEXT NOT NULL DEFAULT '',
  secret_expires_at DATE,
  default_folder TEXT NOT NULL DEFAULT 'BANCOLOMBIA_MOVIMIENTOS',
  sync_interval_minutes INTEGER NOT NULL DEFAULT 5 CHECK (sync_interval_minutes BETWEEN 1 AND 1440),
  status transaction_integration_status_enum NOT NULL DEFAULT 'NOT_CONFIGURED',
  last_validated_at TIMESTAMPTZ,
  last_validation_result TEXT,
  last_error TEXT,
  -- Administrative switch. A disabled integration must never be
  -- re-enabled by stored fallbacks — only by this flag (spec §86).
  is_active BOOLEAN NOT NULL DEFAULT false,
  published_version INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_transaction_integrations_account_name
  ON transaction_microsoft_integrations(account_id, lower(trim(name)));

ALTER TABLE transaction_microsoft_integrations ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_microsoft_integrations;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_microsoft_integrations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_MICROSOFT_CREDENTIALS (server-only)
-- Client secret encrypted with TRANSACTIONS_ENCRYPTION_KEY.
-- RLS: enabled, ZERO policies — clients see nothing.
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_microsoft_credentials (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  integration_id UUID NOT NULL UNIQUE REFERENCES transaction_microsoft_integrations(id) ON DELETE CASCADE,
  secret_encrypted TEXT NOT NULL,
  key_version TEXT NOT NULL DEFAULT 'v1',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE transaction_microsoft_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON transaction_microsoft_credentials FROM anon, authenticated;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_microsoft_credentials;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_microsoft_credentials
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_BANKS
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_banks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  code TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  short_name TEXT,
  country TEXT NOT NULL DEFAULT 'CO',
  currency TEXT NOT NULL DEFAULT 'COP',
  website TEXT,
  logo_url TEXT,
  color TEXT CHECK (color IS NULL OR color ~ '^#[0-9a-fA-F]{6}$'),
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_transaction_banks_account_name
  ON transaction_banks(account_id, lower(trim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS idx_transaction_banks_account_code
  ON transaction_banks(account_id, lower(code)) WHERE code <> '';

CREATE INDEX IF NOT EXISTS idx_transaction_banks_account_active
  ON transaction_banks(account_id, is_active);

ALTER TABLE transaction_banks ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_banks;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_banks
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_BANK_ACCOUNTS
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_bank_accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- RESTRICT: a bank with accounts (and those with movements) can't
  -- be silently destroyed — the API blocks deletion explicitly too.
  bank_id UUID NOT NULL REFERENCES transaction_banks(id) ON DELETE RESTRICT,
  internal_code TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 and 160),
  type transaction_bank_account_type_enum NOT NULL DEFAULT 'AHORROS',
  holder_name TEXT,
  holder_document TEXT,
  last_digits TEXT CHECK (last_digits IS NULL OR last_digits ~ '^[0-9]{4}$'),
  masked_number TEXT,
  currency TEXT NOT NULL DEFAULT 'COP',
  process_from_date DATE,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_transaction_bank_accounts_account
  ON transaction_bank_accounts(account_id, is_active);
CREATE INDEX IF NOT EXISTS idx_transaction_bank_accounts_bank
  ON transaction_bank_accounts(bank_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_transaction_bank_accounts_account_name
  ON transaction_bank_accounts(account_id, lower(trim(name)));

ALTER TABLE transaction_bank_accounts ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_bank_accounts;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_bank_accounts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_EMAIL_CONNECTIONS
-- One row per authorized mailbox (Hotmail/Outlook). Cursor + lock
-- live here so the cron can claim connections atomically.
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_email_connections (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  integration_id UUID NOT NULL REFERENCES transaction_microsoft_integrations(id) ON DELETE RESTRICT,
  email TEXT NOT NULL CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  provider TEXT NOT NULL DEFAULT 'outlook',
  -- Stable Microsoft account identifier (oid from ID token claims).
  ms_account_id TEXT,
  folder_name TEXT,
  folder_id TEXT,
  import_from_date DATE,
  -- NULL = inherit the integration default (spec §36).
  sync_interval_minutes INTEGER CHECK (sync_interval_minutes IS NULL OR sync_interval_minutes BETWEEN 1 AND 1440),
  auto_sync BOOLEAN NOT NULL DEFAULT true,
  auth_status transaction_connection_auth_enum NOT NULL DEFAULT 'NOT_AUTHORIZED',
  last_sync_at TIMESTAMPTZ,
  last_success_sync_at TIMESTAMPTZ,
  next_sync_at TIMESTAMPTZ,
  last_error TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  -- Delta Query cursor (opaque, returned by Microsoft — never edited).
  delta_link TEXT,
  -- Atomic execution lock for the cron / manual sync.
  locked_until TIMESTAMPTZ,
  lock_token UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_transaction_email_connections_account_email
  ON transaction_email_connections(account_id, lower(email));
CREATE INDEX IF NOT EXISTS idx_transaction_email_connections_due
  ON transaction_email_connections(next_sync_at)
  WHERE auto_sync AND auth_status = 'AUTHORIZED';
CREATE INDEX IF NOT EXISTS idx_transaction_email_connections_integration
  ON transaction_email_connections(integration_id);

ALTER TABLE transaction_email_connections ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_email_connections;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_email_connections
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_EMAIL_TOKENS (server-only)
-- OAuth access/refresh tokens, AES-256-GCM encrypted.
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_email_tokens (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL UNIQUE REFERENCES transaction_email_connections(id) ON DELETE CASCADE,
  access_token_encrypted TEXT NOT NULL,
  refresh_token_encrypted TEXT,
  scope TEXT,
  expires_at TIMESTAMPTZ,
  key_version TEXT NOT NULL DEFAULT 'v1',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE transaction_email_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON transaction_email_tokens FROM anon, authenticated;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_email_tokens;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_email_tokens
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_BANK_ACCOUNT_EMAILS (N:M relation)
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_bank_account_emails (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  bank_account_id UUID NOT NULL REFERENCES transaction_bank_accounts(id) ON DELETE CASCADE,
  email_connection_id UUID NOT NULL REFERENCES transaction_email_connections(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (bank_account_id, email_connection_id)
);

CREATE INDEX IF NOT EXISTS idx_transaction_bae_account
  ON transaction_bank_account_emails(account_id);
CREATE INDEX IF NOT EXISTS idx_transaction_bae_connection
  ON transaction_bank_account_emails(email_connection_id);

ALTER TABLE transaction_bank_account_emails ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- RLS — CONFIGURATION LAYER
--
-- Read model (spec §5: hiding a menu option is never the only
-- protection; APIs enforce their own role gates):
--   settings / integrations / banks / accounts / connections / relation
--     → SELECT all members; writes admin+.
--   credentials / tokens → NO client access at all.
-- ============================================================
DROP POLICY IF EXISTS transaction_settings_select ON transaction_settings;
DROP POLICY IF EXISTS transaction_settings_modify ON transaction_settings;
CREATE POLICY transaction_settings_select ON transaction_settings FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY transaction_settings_modify ON transaction_settings FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS transaction_integrations_select ON transaction_microsoft_integrations;
DROP POLICY IF EXISTS transaction_integrations_modify ON transaction_microsoft_integrations;
CREATE POLICY transaction_integrations_select ON transaction_microsoft_integrations FOR SELECT
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY transaction_integrations_modify ON transaction_microsoft_integrations FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS transaction_banks_select ON transaction_banks;
DROP POLICY IF EXISTS transaction_banks_modify ON transaction_banks;
CREATE POLICY transaction_banks_select ON transaction_banks FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY transaction_banks_modify ON transaction_banks FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS transaction_bank_accounts_select ON transaction_bank_accounts;
DROP POLICY IF EXISTS transaction_bank_accounts_modify ON transaction_bank_accounts;
CREATE POLICY transaction_bank_accounts_select ON transaction_bank_accounts FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY transaction_bank_accounts_modify ON transaction_bank_accounts FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS transaction_email_connections_select ON transaction_email_connections;
DROP POLICY IF EXISTS transaction_email_connections_modify ON transaction_email_connections;
CREATE POLICY transaction_email_connections_select ON transaction_email_connections FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY transaction_email_connections_modify ON transaction_email_connections FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS transaction_bae_select ON transaction_bank_account_emails;
DROP POLICY IF EXISTS transaction_bae_modify ON transaction_bank_account_emails;
CREATE POLICY transaction_bae_select ON transaction_bank_account_emails FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY transaction_bae_modify ON transaction_bank_account_emails FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
