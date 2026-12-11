-- ============================================================
-- 066_transaction_rules.sql — Bank transactions module (rules)
--
-- Part 2/3 of the transactions module: the configurable processing
-- engine (spec §38–§46). Everything the engine uses to decide is a
-- ROW, not code:
--
--   1. transaction_senders          — authorized senders
--   2. transaction_templates        — processing templates (created
--                                     first: other tables FK it)
--   3. transaction_filter_groups    — AND/OR condition groups
--   4. transaction_filter_rules     — identification rules
--   5. transaction_exclusions       — absolute-priority exclusions
--   6. transaction_extraction_rules — regex field extraction
--   7. transaction_config_versions  — publish snapshots (PREVIEW /
--                                     SIMULAR / APLICAR / restore)
--
-- Design notes
--   - Regex patterns are length-capped and validated server-side
--     (CRUD + engine) against ReDoS (spec §44); invalid patterns
--     are rejected at write time.
--   - Extraction rules ship INACTIVE by default: templates are not
--     "supported" until validated with real anonymized samples
--     (spec §91).
--   - Transformations are a closed catalog — no user-provided code
--     ever executes (spec §43).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'transaction_template_status_enum') THEN
    CREATE TYPE transaction_template_status_enum AS ENUM ('DRAFT', 'ACTIVE', 'DISABLED');
  END IF;
END $$;

-- ============================================================
-- TRANSACTION_SENDERS (authorized senders)
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_senders (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  description TEXT,
  -- Exactly one of these is used, driven by match_type.
  email_address TEXT CHECK (email_address IS NULL OR email_address ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  domain TEXT CHECK (domain IS NULL OR domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  match_type TEXT NOT NULL DEFAULT 'EXACT_EMAIL'
    CHECK (match_type IN ('EXACT_EMAIL', 'DOMAIN', 'SUBDOMAIN', 'PATTERN')),
  -- PATTERN stores a validated regex (server-checked at write time).
  pattern TEXT,
  allow_subdomains BOOLEAN NOT NULL DEFAULT false,
  bank_id UUID REFERENCES transaction_banks(id) ON DELETE SET NULL,
  email_connection_id UUID REFERENCES transaction_email_connections(id) ON DELETE CASCADE,
  priority INTEGER NOT NULL DEFAULT 100,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_transaction_senders_account_active
  ON transaction_senders(account_id, is_active, priority);

ALTER TABLE transaction_senders ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_senders;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_senders
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_TEMPLATES (processing templates)
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_templates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  description TEXT,
  bank_id UUID REFERENCES transaction_banks(id) ON DELETE CASCADE,
  movement_type TEXT NOT NULL DEFAULT 'NO_IDENTIFICADO' CHECK (movement_type IN (
    'TRANSFERENCIA_RECIBIDA', 'CONSIGNACION_RECIBIDA',
    'TRANSFERENCIA_INTERBANCARIA_RECIBIDA', 'ABONO_RECIBIDO',
    'OTRO_INGRESO', 'REVERSO', 'NO_IDENTIFICADO'
  )),
  -- Fields that MUST be extracted for the movement to register
  -- without review (spec §45).
  required_fields TEXT[] NOT NULL DEFAULT '{AMOUNT,DATE}'
    CHECK (required_fields <@ ARRAY[
      'AMOUNT','CURRENCY','DATE','TIME','MOVEMENT_TYPE','DEST_ACCOUNT',
      'LAST_DIGITS','PAYER_NAME','PAYER_DOCUMENT','ORIGIN_BANK',
      'ORIGIN_ACCOUNT','REFERENCE','RECEIPT_NUMBER','AUTH_NUMBER','DESCRIPTION'
    ]::text[]),
  status transaction_template_status_enum NOT NULL DEFAULT 'DRAFT',
  version INTEGER NOT NULL DEFAULT 1,
  priority INTEGER NOT NULL DEFAULT 100,
  published_at TIMESTAMPTZ,
  published_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_transaction_templates_account_name
  ON transaction_templates(account_id, lower(trim(name)));
CREATE INDEX IF NOT EXISTS idx_transaction_templates_account_active
  ON transaction_templates(account_id, status, priority);

ALTER TABLE transaction_templates ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_templates;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_templates
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_FILTER_GROUPS (AND/OR condition groups)
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_filter_groups (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'GENERAL'
    CHECK (scope IN ('GENERAL', 'BANK', 'BANK_ACCOUNT', 'EMAIL', 'TEMPLATE')),
  bank_id UUID REFERENCES transaction_banks(id) ON DELETE CASCADE,
  bank_account_id UUID REFERENCES transaction_bank_accounts(id) ON DELETE CASCADE,
  email_connection_id UUID REFERENCES transaction_email_connections(id) ON DELETE CASCADE,
  template_id UUID REFERENCES transaction_templates(id) ON DELETE CASCADE,
  logic TEXT NOT NULL DEFAULT 'AND' CHECK (logic IN ('AND', 'OR')),
  priority INTEGER NOT NULL DEFAULT 100,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE transaction_filter_groups ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_filter_groups;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_filter_groups
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_FILTER_RULES (identification rules)
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_filter_rules (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  group_id UUID REFERENCES transaction_filter_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  description TEXT,
  scope TEXT NOT NULL DEFAULT 'GENERAL'
    CHECK (scope IN ('GENERAL', 'BANK', 'BANK_ACCOUNT', 'EMAIL', 'TEMPLATE')),
  bank_id UUID REFERENCES transaction_banks(id) ON DELETE CASCADE,
  bank_account_id UUID REFERENCES transaction_bank_accounts(id) ON DELETE CASCADE,
  email_connection_id UUID REFERENCES transaction_email_connections(id) ON DELETE CASCADE,
  template_id UUID REFERENCES transaction_templates(id) ON DELETE CASCADE,
  field TEXT NOT NULL CHECK (field IN ('SENDER', 'SENDER_DOMAIN', 'RECIPIENT', 'SUBJECT', 'BODY', 'NORMALIZED_TEXT')),
  operator TEXT NOT NULL CHECK (operator IN (
    'CONTAINS', 'NOT_CONTAINS', 'EQUALS', 'NOT_EQUALS',
    'STARTS_WITH', 'ENDS_WITH', 'REGEX', 'NOT_REGEX'
  )),
  value TEXT NOT NULL CHECK (length(value) <= 1000),
  case_sensitive BOOLEAN NOT NULL DEFAULT false,
  ignore_accents BOOLEAN NOT NULL DEFAULT true,
  rule_type TEXT NOT NULL DEFAULT 'INCLUSION'
    CHECK (rule_type IN ('INCLUSION', 'EXCLUSION', 'CLASSIFICATION', 'BANK_ID', 'ACCOUNT_ID', 'TEMPLATE_ID')),
  priority INTEGER NOT NULL DEFAULT 100,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_transaction_filter_rules_account_active
  ON transaction_filter_rules(account_id, is_active, priority);
CREATE INDEX IF NOT EXISTS idx_transaction_filter_rules_group
  ON transaction_filter_rules(group_id);

ALTER TABLE transaction_filter_rules ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_filter_rules;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_filter_rules
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_EXCLUSIONS (absolute priority — spec §41)
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_exclusions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  description TEXT,
  exclusion_type TEXT NOT NULL
    CHECK (exclusion_type IN ('EMAIL', 'DOMAIN', 'SUBDOMAIN', 'SENDER_PATTERN', 'RECIPIENT', 'SUBJECT', 'KEYWORD', 'CONTENT_REGEX')),
  -- Which message part the value is matched against. Metadata-level
  -- exclusions (SENDER/DOMAIN/RECIPIENT/SUBJECT) are evaluated
  -- BEFORE fetching the body (privacy + cost).
  field TEXT NOT NULL DEFAULT 'SENDER'
    CHECK (field IN ('SENDER', 'SENDER_DOMAIN', 'RECIPIENT', 'SUBJECT', 'BODY', 'NORMALIZED_TEXT')),
  operator TEXT NOT NULL DEFAULT 'EQUALS'
    CHECK (operator IN ('EQUALS', 'CONTAINS', 'STARTS_WITH', 'ENDS_WITH', 'REGEX', 'DOMAIN_MATCH')),
  value TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 1000),
  scope TEXT NOT NULL DEFAULT 'GENERAL'
    CHECK (scope IN ('GENERAL', 'BANK', 'BANK_ACCOUNT', 'EMAIL', 'TEMPLATE')),
  bank_id UUID REFERENCES transaction_banks(id) ON DELETE CASCADE,
  bank_account_id UUID REFERENCES transaction_bank_accounts(id) ON DELETE CASCADE,
  email_connection_id UUID REFERENCES transaction_email_connections(id) ON DELETE CASCADE,
  template_id UUID REFERENCES transaction_templates(id) ON DELETE CASCADE,
  priority INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_transaction_exclusions_account_active
  ON transaction_exclusions(account_id, is_active, priority, field);

ALTER TABLE transaction_exclusions ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_exclusions;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_exclusions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_EXTRACTION_RULES (regex → target field)
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_extraction_rules (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  description TEXT,
  bank_id UUID REFERENCES transaction_banks(id) ON DELETE CASCADE,
  template_id UUID REFERENCES transaction_templates(id) ON DELETE CASCADE,
  source_field TEXT NOT NULL DEFAULT 'BODY'
    CHECK (source_field IN ('SUBJECT', 'BODY', 'NORMALIZED_TEXT')),
  target_field TEXT NOT NULL CHECK (target_field IN (
    'AMOUNT', 'CURRENCY', 'DATE', 'TIME', 'MOVEMENT_TYPE',
    'DEST_ACCOUNT', 'LAST_DIGITS', 'PAYER_NAME', 'PAYER_DOCUMENT',
    'ORIGIN_BANK', 'ORIGIN_ACCOUNT', 'REFERENCE',
    'RECEIPT_NUMBER', 'AUTH_NUMBER', 'DESCRIPTION'
  )),
  -- Length cap + syntax/ReDoS validation at write time and before
  -- every execution (spec §44).
  pattern TEXT NOT NULL CHECK (length(pattern) BETWEEN 1 AND 500),
  flags TEXT NOT NULL DEFAULT 'i' CHECK (flags ~* '^[gimsuvxy]*$'),
  capture_group INTEGER NOT NULL DEFAULT 1 CHECK (capture_group BETWEEN 1 AND 20),
  data_type TEXT NOT NULL DEFAULT 'TEXT' CHECK (data_type IN ('TEXT', 'AMOUNT', 'DATE', 'TIME')),
  -- Expected monetary format: COP_ES ($1.250.000,00), COP_EN
  -- ($500,000.00) — drives the exact-decimal conversion.
  expected_format TEXT NOT NULL DEFAULT 'COP_ES'
    CHECK (expected_format IN ('COP_ES', 'COP_EN', 'PLAIN')),
  -- Closed transformation catalog — never user code (spec §43).
  transformation TEXT NOT NULL DEFAULT 'NONE' CHECK (transformation IN (
    'NONE', 'TRIM', 'NORMALIZE_SPACES', 'UPPER', 'LOWER',
    'DIGITS_ONLY', 'LAST_DIGITS', 'CURRENCY_CO', 'CURRENCY_INT',
    'DATE_CONVERT', 'TIME_CONVERT', 'NORMALIZE_REFERENCE', 'STRIP_INVALID'
  )),
  is_required BOOLEAN NOT NULL DEFAULT false,
  priority INTEGER NOT NULL DEFAULT 100,
  -- INACTIVE until validated with real anonymized samples (§91).
  is_active BOOLEAN NOT NULL DEFAULT false,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_transaction_extraction_rules_account_active
  ON transaction_extraction_rules(account_id, is_active, priority);

ALTER TABLE transaction_extraction_rules ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON transaction_extraction_rules;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON transaction_extraction_rules
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- TRANSACTION_CONFIG_VERSIONS (APLICAR snapshots + restore)
-- ============================================================
CREATE TABLE IF NOT EXISTS transaction_config_versions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('TEMPLATE', 'RULESET', 'INTEGRATION', 'FULL')),
  entity_id UUID,
  version INTEGER NOT NULL,
  snapshot JSONB NOT NULL,
  change_summary TEXT,
  validation_result TEXT,
  published_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transaction_config_versions_entity
  ON transaction_config_versions(account_id, entity_type, entity_id, version DESC);

ALTER TABLE transaction_config_versions ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- RLS — RULES LAYER
-- Rules/regex/templates power the finance engine; admin+ only
-- (viewer/agent never configure, per the permission matrix).
-- ============================================================
DROP POLICY IF EXISTS transaction_senders_select ON transaction_senders;
DROP POLICY IF EXISTS transaction_senders_modify ON transaction_senders;
CREATE POLICY transaction_senders_select ON transaction_senders FOR SELECT
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY transaction_senders_modify ON transaction_senders FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS transaction_templates_select ON transaction_templates;
DROP POLICY IF EXISTS transaction_templates_modify ON transaction_templates;
CREATE POLICY transaction_templates_select ON transaction_templates FOR SELECT
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY transaction_templates_modify ON transaction_templates FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS transaction_filter_groups_select ON transaction_filter_groups;
DROP POLICY IF EXISTS transaction_filter_groups_modify ON transaction_filter_groups;
CREATE POLICY transaction_filter_groups_select ON transaction_filter_groups FOR SELECT
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY transaction_filter_groups_modify ON transaction_filter_groups FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS transaction_filter_rules_select ON transaction_filter_rules;
DROP POLICY IF EXISTS transaction_filter_rules_modify ON transaction_filter_rules;
CREATE POLICY transaction_filter_rules_select ON transaction_filter_rules FOR SELECT
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY transaction_filter_rules_modify ON transaction_filter_rules FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS transaction_exclusions_select ON transaction_exclusions;
DROP POLICY IF EXISTS transaction_exclusions_modify ON transaction_exclusions;
CREATE POLICY transaction_exclusions_select ON transaction_exclusions FOR SELECT
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY transaction_exclusions_modify ON transaction_exclusions FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS transaction_extraction_rules_select ON transaction_extraction_rules;
DROP POLICY IF EXISTS transaction_extraction_rules_modify ON transaction_extraction_rules;
CREATE POLICY transaction_extraction_rules_select ON transaction_extraction_rules FOR SELECT
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY transaction_extraction_rules_modify ON transaction_extraction_rules FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS transaction_config_versions_select ON transaction_config_versions;
DROP POLICY IF EXISTS transaction_config_versions_modify ON transaction_config_versions;
CREATE POLICY transaction_config_versions_select ON transaction_config_versions FOR SELECT
  USING (is_account_member(account_id, 'admin'));
CREATE POLICY transaction_config_versions_modify ON transaction_config_versions FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
