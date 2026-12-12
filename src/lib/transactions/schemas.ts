// ============================================================
// Field schemas for the transactions CRUD routes. Imported by the
// route files so `SCHEMA_REGISTRY` is populated at module load.
// Coercers come from the F toolkit (api.ts).
// ============================================================

import { F, registerSchema } from "./api";

const TENANTS = ["consumers", "organizations", "common"] as const;
const ACCOUNT_TYPES = ["AHORROS", "CORRIENTE", "BILLETERA_DIGITAL", "DEPOSITO_ELECTRONICO", "OTRO"] as const;
const MATCH_TYPES = ["EXACT_EMAIL", "DOMAIN", "SUBDOMAIN", "PATTERN"] as const;
const RULE_FIELDS = ["SENDER", "SENDER_DOMAIN", "RECIPIENT", "SUBJECT", "BODY", "NORMALIZED_TEXT"] as const;
const RULE_OPERATORS = ["CONTAINS", "NOT_CONTAINS", "EQUALS", "NOT_EQUALS", "STARTS_WITH", "ENDS_WITH", "REGEX", "NOT_REGEX"] as const;
const RULE_TYPES = ["INCLUSION", "EXCLUSION", "CLASSIFICATION", "BANK_ID", "ACCOUNT_ID", "TEMPLATE_ID"] as const;
const SCOPES = ["GENERAL", "BANK", "BANK_ACCOUNT", "EMAIL", "TEMPLATE"] as const;
const EXCL_TYPES = ["EMAIL", "DOMAIN", "SUBDOMAIN", "SENDER_PATTERN", "RECIPIENT", "SUBJECT", "KEYWORD", "CONTENT_REGEX"] as const;
const EXCL_OPERATORS = ["EQUALS", "CONTAINS", "STARTS_WITH", "ENDS_WITH", "REGEX", "DOMAIN_MATCH"] as const;
const SOURCE_FIELDS = ["SUBJECT", "BODY", "NORMALIZED_TEXT"] as const;
const TARGETS = [
  "AMOUNT", "CURRENCY", "DATE", "TIME", "MOVEMENT_TYPE", "DEST_ACCOUNT",
  "LAST_DIGITS", "PAYER_NAME", "PAYER_DOCUMENT", "ORIGIN_BANK",
  "ORIGIN_ACCOUNT", "REFERENCE", "RECEIPT_NUMBER", "AUTH_NUMBER", "DESCRIPTION",
] as const;
const DATA_TYPES = ["TEXT", "AMOUNT", "DATE", "TIME"] as const;
const FORMATS = ["COP_ES", "COP_EN", "PLAIN"] as const;
const TRANSFORMATIONS = [
  "NONE", "TRIM", "NORMALIZE_SPACES", "UPPER", "LOWER", "DIGITS_ONLY",
  "LAST_DIGITS", "CURRENCY_CO", "CURRENCY_INT", "DATE_CONVERT",
  "TIME_CONVERT", "NORMALIZE_REFERENCE", "STRIP_INVALID",
] as const;
const MOVEMENT_TYPES = [
  "TRANSFERENCIA_RECIBIDA", "CONSIGNACION_RECIBIDA",
  "TRANSFERENCIA_INTERBANCARIA_RECIBIDA", "ABONO_RECIBIDO",
  "OTRO_INGRESO", "REVERSO", "NO_IDENTIFICADO",
] as const;
const TEMPLATE_STATUSES = ["DRAFT", "ACTIVE", "DISABLED"] as const;

const digits4 = (v: unknown): unknown => {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).replace(/\D/g, "");
  if (s.length !== 4) throw new Error("expected-4-digits");
  return s;
};

const emailOrNull = (v: unknown): unknown => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string") throw new Error("expected-string");
  const out = v.trim().toLowerCase();
  if (out && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(out)) throw new Error("expected-email");
  return out || null;
};

const email = (v: unknown): unknown => {
  const out = emailOrNull(v);
  if (!out) throw new Error("expected-email");
  return out;
};

const domainOrNull = (v: unknown): unknown => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string") throw new Error("expected-string");
  const out = v.trim().toLowerCase();
  if (out && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(out)) throw new Error("expected-domain");
  return out || null;
};

registerSchema("transaction_settings", {
  processing_enabled: F.bool,
  auto_sync_enabled: F.bool,
  timezone: F.str(60),
  currency: F.str(3),
  import_from_date: F.dateOrNull,
  max_messages_per_run: F.int(1, 5000),
  max_retries: F.int(0, 20),
  max_run_minutes: F.int(1, 120),
  store_excluded_content: F.bool,
  store_candidate_content: F.bool,
  strict_mode: F.bool,
  trust_folder_content: F.bool,
  duplicate_policy: F.enumv(["REVIEW", "SKIP"]),
  unidentified_policy: F.enumv(["REVIEW", "IGNORE"]),
  incomplete_policy: F.enumv(["REVIEW", "IGNORE"]),
  notifications_enabled: F.bool,
  auto_verify: F.bool,
  auto_reconcile: F.bool,
  retention_days: F.intOrNull(30, 36500),
});

registerSchema("transaction_microsoft_integrations", {
  name: F.str(120),
  description: F.strOrNull(500),
  client_id: F.str(36),
  object_id: F.str(36),
  directory_id: F.str(36),
  tenant_id: (v) => {
    const s = String(F.str(64)(v));
    if (!(TENANTS as readonly string[]).includes(s) && !/^[0-9a-fA-F-]{36}$/.test(s)) {
      throw new Error("expected-tenant");
    }
    return s;
  },
  secret_id: F.strOrNull(100),
  secret_description: F.strOrNull(200),
  secret_expires_at: F.dateOrNull,
  default_folder: F.str(160),
  sync_interval_minutes: F.int(1, 1440),
  // is_active is flipped ONLY through the activate/deactivate action.
});

registerSchema("transaction_banks", {
  code: F.strOrNull(40),
  name: F.str(120),
  short_name: F.strOrNull(60),
  country: F.strOrNull(2),
  currency: F.str(3),
  website: F.strOrNull(300),
  logo_url: F.strOrNull(500),
  color: (v) => {
    const s = F.strOrNull(7)(v) as string | null;
    if (s && !/^#[0-9a-fA-F]{6}$/.test(s)) throw new Error("expected-color");
    return s;
  },
  description: F.strOrNull(1000),
  is_active: F.bool,
});

registerSchema("transaction_bank_accounts", {
  bank_id: F.uuid,
  internal_code: F.strOrNull(60),
  name: F.str(160),
  type: F.enumv(ACCOUNT_TYPES),
  holder_name: F.strOrNull(160),
  holder_document: F.strOrNull(60),
  last_digits: digits4,
  masked_number: F.strOrNull(40),
  currency: F.str(3),
  process_from_date: F.dateOrNull,
  notes: F.strOrNull(1000),
  is_active: F.bool,
});

registerSchema("transaction_senders", {
  name: F.str(120),
  description: F.strOrNull(500),
  email_address: emailOrNull,
  domain: domainOrNull,
  match_type: F.enumv(MATCH_TYPES),
  pattern: F.strOrNull(500),
  allow_subdomains: F.bool,
  bank_id: F.uuidOrNull,
  email_connection_id: F.uuidOrNull,
  priority: F.int(0, 100000),
  is_active: F.bool,
});

registerSchema("transaction_filter_groups", {
  name: F.str(160),
  scope: F.enumv(SCOPES),
  bank_id: F.uuidOrNull,
  bank_account_id: F.uuidOrNull,
  email_connection_id: F.uuidOrNull,
  template_id: F.uuidOrNull,
  logic: F.enumv(["AND", "OR"]),
  priority: F.int(0, 100000),
  is_active: F.bool,
});

registerSchema("transaction_filter_rules", {
  group_id: F.uuidOrNull,
  name: F.str(160),
  description: F.strOrNull(500),
  scope: F.enumv(SCOPES),
  bank_id: F.uuidOrNull,
  bank_account_id: F.uuidOrNull,
  email_connection_id: F.uuidOrNull,
  template_id: F.uuidOrNull,
  field: F.enumv(RULE_FIELDS),
  operator: F.enumv(RULE_OPERATORS),
  value: F.str(1000),
  case_sensitive: F.bool,
  ignore_accents: F.bool,
  rule_type: F.enumv(RULE_TYPES),
  priority: F.int(0, 100000),
  is_active: F.bool,
});

registerSchema("transaction_exclusions", {
  name: F.str(160),
  description: F.strOrNull(500),
  exclusion_type: F.enumv(EXCL_TYPES),
  field: F.enumv(RULE_FIELDS),
  operator: F.enumv(EXCL_OPERATORS),
  value: F.str(1000),
  scope: F.enumv(SCOPES),
  bank_id: F.uuidOrNull,
  bank_account_id: F.uuidOrNull,
  email_connection_id: F.uuidOrNull,
  template_id: F.uuidOrNull,
  priority: F.int(0, 100000),
  is_active: F.bool,
});

registerSchema("transaction_extraction_rules", {
  name: F.str(160),
  description: F.strOrNull(500),
  bank_id: F.uuidOrNull,
  template_id: F.uuidOrNull,
  source_field: F.enumv(SOURCE_FIELDS),
  target_field: F.enumv(TARGETS),
  pattern: F.str(500),
  flags: (v) => {
    const s = String(F.str(10)(v));
    if (!/^[gimsuvxy]*$/.test(s)) throw new Error("expected-flags");
    return s;
  },
  capture_group: F.int(1, 20),
  data_type: F.enumv(DATA_TYPES),
  expected_format: F.enumv(FORMATS),
  transformation: F.enumv(TRANSFORMATIONS),
  is_required: F.bool,
  priority: F.int(0, 100000),
  is_active: F.bool,
});

registerSchema("transaction_templates", {
  name: F.str(160),
  description: F.strOrNull(500),
  bank_id: F.uuidOrNull,
  movement_type: F.enumv(MOVEMENT_TYPES),
  required_fields: F.strArray,
  status: F.enumv(TEMPLATE_STATUSES),
  priority: F.int(0, 100000),
  // version / published_at / published_by are server-managed.
});

registerSchema("transaction_email_connections", {
  email,
  provider: F.str(30),
  folder_name: F.strOrNull(200),
  folder_id: F.strOrNull(200),
  import_from_date: F.dateOrNull,
  sync_interval_minutes: F.intOrNull(1, 1440),
  auto_sync: F.bool,
});
