// ============================================================
// Bank transactions module — shared types (UI + server lib).
// Mirrors migrations 065–067 (transaction_* tables).
// ============================================================

export type TransactionIntegrationStatus =
  | "NOT_CONFIGURED"
  | "PENDING_VALIDATION"
  | "ACTIVE"
  | "INVALID_CONFIGURATION"
  | "SECRET_EXPIRING"
  | "SECRET_EXPIRED"
  | "DISABLED"
  | "ERROR";

export type BankAccountType =
  | "AHORROS"
  | "CORRIENTE"
  | "BILLETERA_DIGITAL"
  | "DEPOSITO_ELECTRONICO"
  | "OTRO";

export type ConnectionAuthStatus =
  | "NOT_AUTHORIZED"
  | "PENDING"
  | "AUTHORIZED"
  | "RECONNECT_REQUIRED"
  | "ERROR"
  | "DISCONNECTED";

export type MovementType =
  | "TRANSFERENCIA_RECIBIDA"
  | "CONSIGNACION_RECIBIDA"
  | "TRANSFERENCIA_INTERBANCARIA_RECIBIDA"
  | "ABONO_RECIBIDO"
  | "OTRO_INGRESO"
  | "REVERSO"
  | "NO_IDENTIFICADO";

export type MovementProcessingStatus =
  | "PENDING"
  | "PROCESSED"
  | "IGNORED"
  | "EXCLUDED"
  | "DUPLICATE"
  | "REVIEW_REQUIRED"
  | "ERROR";

export type MovementVerificationStatus =
  | "DETECTED"
  | "PENDING_VERIFICATION"
  | "VERIFIED"
  | "REJECTED"
  | "REVERSED";

export type MovementReconciliationStatus =
  | "UNRECONCILED"
  | "SUGGESTED"
  | "PARTIALLY_RECONCILED"
  | "RECONCILED"
  | "CANCELLED";

export type TemplateStatus = "DRAFT" | "ACTIVE" | "DISABLED";

export type RuleScope = "GENERAL" | "BANK" | "BANK_ACCOUNT" | "EMAIL" | "TEMPLATE";

export type ExtractionTarget =
  | "AMOUNT"
  | "CURRENCY"
  | "DATE"
  | "TIME"
  | "MOVEMENT_TYPE"
  | "DEST_ACCOUNT"
  | "LAST_DIGITS"
  | "PAYER_NAME"
  | "PAYER_DOCUMENT"
  | "ORIGIN_BANK"
  | "ORIGIN_ACCOUNT"
  | "REFERENCE"
  | "RECEIPT_NUMBER"
  | "AUTH_NUMBER"
  | "DESCRIPTION";

export type ExtractionTransformation =
  | "NONE"
  | "TRIM"
  | "NORMALIZE_SPACES"
  | "UPPER"
  | "LOWER"
  | "DIGITS_ONLY"
  | "LAST_DIGITS"
  | "CURRENCY_CO"
  | "CURRENCY_INT"
  | "DATE_CONVERT"
  | "TIME_CONVERT"
  | "NORMALIZE_REFERENCE"
  | "STRIP_INVALID";

export interface TransactionSettings {
  id: string;
  account_id: string;
  processing_enabled: boolean;
  auto_sync_enabled: boolean;
  timezone: string;
  currency: string;
  import_from_date: string | null;
  max_messages_per_run: number;
  max_retries: number;
  max_run_minutes: number;
  store_excluded_content: boolean;
  store_candidate_content: boolean;
  strict_mode: boolean;
  /** TRUE = process every candidate in the selected folder without
   *  the authorized-sender gate (the mailbox rule IS the filter). */
  trust_folder_content: boolean;
  duplicate_policy: "REVIEW" | "SKIP";
  unidentified_policy: "REVIEW" | "IGNORE";
  incomplete_policy: "REVIEW" | "IGNORE";
  notifications_enabled: boolean;
  auto_verify: boolean;
  auto_reconcile: boolean;
  retention_days: number | null;
  created_at: string;
  updated_at: string;
}

export interface TransactionIntegration {
  id: string;
  account_id: string;
  name: string;
  description: string | null;
  client_id: string;
  object_id: string;
  directory_id: string;
  tenant_id: string;
  secret_id: string;
  secret_description: string;
  secret_expires_at: string | null;
  default_folder: string;
  sync_interval_minutes: number;
  status: TransactionIntegrationStatus;
  last_validated_at: string | null;
  last_validation_result: string | null;
  last_error: string | null;
  is_active: boolean;
  published_version: number;
  created_at: string;
  updated_at: string;
  /** Server-only derived data attached by the config service. */
  derived?: {
    authority: string;
    redirect_uri: string;
    graph_url: string;
    scopes: string[];
    has_secret: boolean;
    secret_days_left: number | null;
    effective_status: TransactionIntegrationStatus;
  };
}

export interface TransactionBank {
  id: string;
  account_id: string;
  code: string;
  name: string;
  short_name: string | null;
  country: string;
  currency: string;
  website: string | null;
  logo_url: string | null;
  color: string | null;
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface TransactionBankAccount {
  id: string;
  account_id: string;
  bank_id: string;
  internal_code: string;
  name: string;
  type: BankAccountType;
  holder_name: string | null;
  holder_document: string | null;
  last_digits: string | null;
  masked_number: string | null;
  currency: string;
  process_from_date: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  /** Joined bank name for table rendering. */
  bank?: { id: string; name: string };
}

export interface TransactionEmailConnection {
  id: string;
  account_id: string;
  integration_id: string;
  email: string;
  provider: string;
  ms_account_id: string | null;
  folder_name: string | null;
  folder_id: string | null;
  import_from_date: string | null;
  sync_interval_minutes: number | null;
  auto_sync: boolean;
  auth_status: ConnectionAuthStatus;
  last_sync_at: string | null;
  last_success_sync_at: string | null;
  next_sync_at: string | null;
  last_error: string | null;
  retry_count: number;
  /** Delta Query cursor — opaque Microsoft value, server-only. */
  delta_link?: string | null;
  created_at: string;
  updated_at: string;
}

export interface TransactionSender {
  id: string;
  account_id: string;
  name: string;
  description: string | null;
  email_address: string | null;
  domain: string | null;
  match_type: "EXACT_EMAIL" | "DOMAIN" | "SUBDOMAIN" | "PATTERN";
  pattern: string | null;
  allow_subdomains: boolean;
  bank_id: string | null;
  email_connection_id: string | null;
  priority: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface TransactionFilterGroup {
  id: string;
  account_id: string;
  name: string;
  scope: RuleScope;
  bank_id: string | null;
  bank_account_id: string | null;
  email_connection_id: string | null;
  template_id: string | null;
  logic: "AND" | "OR";
  priority: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface TransactionFilterRule {
  id: string;
  account_id: string;
  group_id: string | null;
  name: string;
  description: string | null;
  scope: RuleScope;
  bank_id: string | null;
  bank_account_id: string | null;
  email_connection_id: string | null;
  template_id: string | null;
  field:
    | "SENDER"
    | "SENDER_DOMAIN"
    | "RECIPIENT"
    | "SUBJECT"
    | "BODY"
    | "NORMALIZED_TEXT";
  operator:
    | "CONTAINS"
    | "NOT_CONTAINS"
    | "EQUALS"
    | "NOT_EQUALS"
    | "STARTS_WITH"
    | "ENDS_WITH"
    | "REGEX"
    | "NOT_REGEX";
  value: string;
  case_sensitive: boolean;
  ignore_accents: boolean;
  rule_type:
    | "INCLUSION"
    | "EXCLUSION"
    | "CLASSIFICATION"
    | "BANK_ID"
    | "ACCOUNT_ID"
    | "TEMPLATE_ID";
  priority: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface TransactionExclusion {
  id: string;
  account_id: string;
  name: string;
  description: string | null;
  exclusion_type:
    | "EMAIL"
    | "DOMAIN"
    | "SUBDOMAIN"
    | "SENDER_PATTERN"
    | "RECIPIENT"
    | "SUBJECT"
    | "KEYWORD"
    | "CONTENT_REGEX";
  field: "SENDER" | "SENDER_DOMAIN" | "RECIPIENT" | "SUBJECT" | "BODY" | "NORMALIZED_TEXT";
  operator: "EQUALS" | "CONTAINS" | "STARTS_WITH" | "ENDS_WITH" | "REGEX" | "DOMAIN_MATCH";
  value: string;
  scope: RuleScope;
  bank_id: string | null;
  bank_account_id: string | null;
  email_connection_id: string | null;
  template_id: string | null;
  priority: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface TransactionExtractionRule {
  id: string;
  account_id: string;
  name: string;
  description: string | null;
  bank_id: string | null;
  template_id: string | null;
  source_field: "SUBJECT" | "BODY" | "NORMALIZED_TEXT";
  target_field: ExtractionTarget;
  pattern: string;
  flags: string;
  capture_group: number;
  data_type: "TEXT" | "AMOUNT" | "DATE" | "TIME";
  expected_format: "COP_ES" | "COP_EN" | "PLAIN";
  transformation: ExtractionTransformation;
  is_required: boolean;
  priority: number;
  is_active: boolean;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface TransactionTemplate {
  id: string;
  account_id: string;
  name: string;
  description: string | null;
  bank_id: string | null;
  movement_type: MovementType;
  required_fields: ExtractionTarget[];
  status: TemplateStatus;
  version: number;
  priority: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TransactionConfigVersion {
  id: string;
  account_id: string;
  entity_type: "TEMPLATE" | "RULESET" | "INTEGRATION" | "FULL";
  entity_id: string | null;
  version: number;
  snapshot: Record<string, unknown>;
  change_summary: string | null;
  validation_result: string | null;
  published_by: string | null;
  published_at: string;
}

export interface TransactionMessage {
  id: string;
  account_id: string;
  connection_id: string | null;
  message_id: string;
  internet_message_id: string;
  sender_email: string | null;
  sender_name: string | null;
  subject: string | null;
  received_at: string | null;
  result: MovementProcessingStatus;
  reason: string | null;
  bank_id: string | null;
  bank_account_id: string | null;
  template_id: string | null;
  template_version: number | null;
  extracted: Record<string, string> | null;
  body_content: string | null;
  body_stored: boolean;
  created_at: string;
  /** Joined for history rendering. */
  connection?: { id: string; email: string } | null;
}

export interface TransactionMovement {
  id: string;
  account_id: string;
  bank_id: string | null;
  bank_account_id: string | null;
  connection_id: string | null;
  message_id: string | null;
  bank_name: string | null;
  bank_account_name: string | null;
  movement_type: MovementType;
  amount: number;
  currency: string;
  txn_date: string | null;
  txn_time: string | null;
  received_at: string | null;
  processed_at: string;
  payer_name: string | null;
  payer_document: string | null;
  origin_bank: string | null;
  origin_account_masked: string | null;
  reference: string | null;
  auth_number: string | null;
  description: string | null;
  contact_id: string | null;
  deal_id: string | null;
  processing_status: MovementProcessingStatus;
  verification_status: MovementVerificationStatus;
  reconciliation_status: MovementReconciliationStatus;
  reconciled_amount: number;
  review_reason: string | null;
  fingerprint: string | null;
  template_id: string | null;
  template_version: number | null;
  verified_by: string | null;
  verified_at: string | null;
  verification_notes: string | null;
  verification_evidence: string | null;
  created_at: string;
  updated_at: string;
  /** Joined for table/detail rendering. */
  contact?: { id: string; name: string; last_name: string | null; phone: string } | null;
  connection?: { id: string; email: string } | null;
  template?: { id: string; name: string } | null;
}

export interface TransactionSyncRun {
  id: string;
  account_id: string;
  connection_id: string | null;
  run_type: "AUTO" | "MANUAL" | "REPROCESS";
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  status: "RUNNING" | "SUCCESS" | "PARTIAL" | "ERROR";
  messages_consulted: number;
  candidates: number;
  processed: number;
  ignored: number;
  excluded: number;
  movements_created: number;
  duplicates_confirmed: number;
  possible_duplicates: number;
  review_required: number;
  errors: number;
  next_sync_at: string | null;
  result_description: string | null;
  error_detail: Array<{ message: string; error: string }> | null;
  triggered_by: string | null;
  /** Joined for history rendering. */
  connection?: { id: string; email: string } | null;
}

export interface TransactionAuditEntry {
  id: string;
  account_id: string;
  user_id: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  correlation_id: string | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  notes: string | null;
  created_at: string;
}
