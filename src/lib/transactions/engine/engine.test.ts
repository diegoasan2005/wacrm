import { describe, expect, it } from "vitest";

import { processMessage, type EngineSnapshot } from "./engine";
import type {
  TransactionSettings,
  TransactionBank,
  TransactionBankAccount,
  TransactionSender,
  TransactionExclusion,
  TransactionFilterRule,
  TransactionExtractionRule,
  TransactionTemplate,
} from "@/types/transactions";

// ============================================================
// Synthetic Bancolombia-style samples — clearly NOT real bank
// emails (spec §91: formats are only "supported" after validation
// with authentic anonymized notifications; these tests prove the
// ENGINE mechanics, not Bancolombia's real format).
// ============================================================

function settings(overrides: Partial<TransactionSettings> = {}): TransactionSettings {
  return {
    id: "s1",
    account_id: "acc1",
    processing_enabled: true,
    auto_sync_enabled: true,
    timezone: "America/Bogota",
    currency: "COP",
    import_from_date: null,
    max_messages_per_run: 200,
    max_retries: 3,
    max_run_minutes: 10,
    store_excluded_content: false,
    store_candidate_content: false,
    strict_mode: true,
    trust_folder_content: false,
    duplicate_policy: "REVIEW",
    unidentified_policy: "REVIEW",
    incomplete_policy: "REVIEW",
    notifications_enabled: true,
    auto_verify: false,
    auto_reconcile: false,
    retention_days: null,
    created_at: "",
    updated_at: "",
    ...overrides,
  };
}

const BANK: TransactionBank = {
  id: "bank1", account_id: "acc1", code: "BANCOLOMBIA", name: "Bancolombia", short_name: null,
  country: "CO", currency: "COP", website: null, logo_url: null, color: null, description: null,
  is_active: true, created_at: "", updated_at: "",
};

const ACCOUNT: TransactionBankAccount = {
  id: "acct1", account_id: "acc1", bank_id: "bank1", internal_code: "", name: "Ahorros ****1234",
  type: "AHORROS", holder_name: "Titular", holder_document: null, last_digits: "1234",
  masked_number: "****1234", currency: "COP", process_from_date: null, notes: null,
  is_active: true, created_at: "", updated_at: "",
};

const SENDER: TransactionSender = {
  id: "snd1", account_id: "acc1", name: "Bancolombia notificaciones", description: null,
  email_address: "notificaciones@bancolombia.com.co", domain: null, match_type: "EXACT_EMAIL",
  pattern: null, allow_subdomains: false, bank_id: "bank1", email_connection_id: null,
  priority: 100, is_active: true, created_at: "", updated_at: "",
};

const TEMPLATE: TransactionTemplate = {
  id: "tmpl1", account_id: "acc1", name: "Transferencia recibida (sintética)", description: null,
  bank_id: "bank1", movement_type: "TRANSFERENCIA_RECIBIDA", required_fields: ["AMOUNT", "DATE"],
  status: "ACTIVE", version: 1, priority: 100, published_at: null, created_at: "", updated_at: "",
};

const RULE_SUBJECT: TransactionFilterRule = {
  id: "rule1", account_id: "acc1", group_id: null, name: "Asunto contiene transferencia", description: null,
  scope: "GENERAL", bank_id: null, bank_account_id: null, email_connection_id: null, template_id: null,
  field: "SUBJECT", operator: "CONTAINS", value: "Transferencia recibida", case_sensitive: false,
  ignore_accents: true, rule_type: "INCLUSION", priority: 100, is_active: true, created_at: "", updated_at: "",
};

const RULE_AMOUNT: TransactionExtractionRule = {
  id: "ext1", account_id: "acc1", name: "Valor", description: null, bank_id: null, template_id: "tmpl1",
  source_field: "BODY", target_field: "AMOUNT", pattern: "valor\\s*recibido\\s*:?\\s*\\$?\\s*([\\d.,]+)",
  flags: "i", capture_group: 1, data_type: "AMOUNT", expected_format: "COP_ES", transformation: "CURRENCY_CO",
  is_required: true, priority: 100, is_active: true, version: 1, created_at: "", updated_at: "",
};

const RULE_DATE: TransactionExtractionRule = {
  ...RULE_AMOUNT,
  id: "ext2", name: "Fecha", target_field: "DATE", is_required: false,
  pattern: "fecha\\s*:?\\s*(\\d{1,2}/\\d{1,2}/\\d{4})", data_type: "DATE", transformation: "DATE_CONVERT",
};

const RULE_REFERENCE: TransactionExtractionRule = {
  ...RULE_AMOUNT,
  id: 'ext4', name: 'Referencia', target_field: 'REFERENCE', is_required: false,
  pattern: 'Referencia:\\s*([A-Z0-9-]+)', data_type: 'TEXT', transformation: 'NORMALIZE_REFERENCE',
};

const RULE_DIGITS: TransactionExtractionRule = {
  ...RULE_AMOUNT,
  id: "ext3", name: "Últimos dígitos", target_field: "LAST_DIGITS", is_required: false,
  pattern: "cuenta[^\\d]*(\\d{4})\\b", data_type: "TEXT", transformation: "NONE",
};

const BODY = `Señor usuario:
Su transferencia recibida fue exitosa.
Valor recibido: $1.250.000,00
Fecha: 10/12/2026
Cuenta de ahorros *1234
Referencia: ABC123456`;

function snapshot(overrides: Partial<EngineSnapshot> = {}): EngineSnapshot {
  return {
    settings: settings(),
    banks: [BANK],
    bankAccounts: [ACCOUNT],
    senders: [SENDER],
    exclusions: [],
    filterRules: [RULE_SUBJECT],
    filterGroups: [],
    extractionRules: [RULE_AMOUNT, RULE_DATE, RULE_DIGITS, RULE_REFERENCE],
    templates: [TEMPLATE],
    bankAccountEmails: [{ bank_account_id: "acct1", email_connection_id: "conn1" }],
    ...overrides,
  };
}

function message(overrides: Record<string, unknown> = {}) {
  return {
    connectionId: "conn1",
    messageId: "msg1",
    internetMessageId: "<m1@bancolombia>",
    fromEmail: "notificaciones@bancolombia.com.co",
    fromName: "Bancolombia",
    toRecipients: ["usuario@hotmail.com"],
    subject: "Transferencia recibida",
    receivedAt: "2026-12-10T15:00:00Z",
    ...overrides,
  };
}

describe("engine pipeline — synthetic samples", () => {
  it("processes a full candidate into PROCESSED with exact amounts and account match", () => {
    const result = processMessage(snapshot(), message(), { content: BODY, contentType: "text" });
    expect(result.outcome).toBe("PROCESSED");
    expect(result.movement?.amount).toBe("1250000.00");
    expect(result.movement?.currency).toBe("COP");
    expect(result.movement?.txn_date).toBe("2026-12-10");
    expect(result.movement?.bank_account_id).toBe("acct1");
    expect(result.movement?.reference).toBe("ABC123456");
    expect(result.movement?.verification_status).toBe("DETECTED");
  });

  it("never auto-verifies: email receipt is not bank confirmation (§77)", () => {
    const result = processMessage(snapshot(), message(), { content: BODY, contentType: "text" });
    expect(result.movement?.verification_status).not.toBe("VERIFIED");
    expect(result.movement?.processing_status).not.toBe("REVERSED");
  });

  it("metadata exclusion wins ABSOLUTELY even with bank keywords (§41)", () => {
    const exclusions: TransactionExclusion[] = [{
      id: "ex1", account_id: "acc1", name: "Trabajo", description: null, exclusion_type: "DOMAIN",
      field: "SENDER_DOMAIN", operator: "EQUALS", value: "empresa.example", scope: "GENERAL",
      bank_id: null, bank_account_id: null, email_connection_id: null, template_id: null,
      priority: 0, is_active: true, created_at: "", updated_at: "",
    }];
    const result = processMessage(
      snapshot({ exclusions }),
      message({ fromEmail: "jefe@empresa.example", subject: "Transferencia recibida — pago proveedor" }),
      { content: "Transferencia recibida por $100", contentType: "text" },
    );
    expect(result.outcome).toBe("EXCLUDED");
    expect(result.reason).toBe("EXCLUDED_DOMAIN");
    expect(result.movement).toBeNull();
  });

  it("content exclusion matches before any movement is drafted", () => {
    const exclusions: TransactionExclusion[] = [{
      id: "ex2", account_id: "acc1", name: "Boletín", description: null, exclusion_type: "KEYWORD",
      field: "SUBJECT", operator: "CONTAINS", value: "boletín", scope: "GENERAL",
      bank_id: null, bank_account_id: null, email_connection_id: null, template_id: null,
      priority: 0, is_active: true, created_at: "", updated_at: "",
    }];
    const result = processMessage(
      snapshot({ exclusions }),
      message({ subject: "Boletín: Transferencia recibida promocional" }),
      { content: BODY, contentType: "text" },
    );
    expect(result.outcome).toBe("EXCLUDED");
    expect(result.reason).toBe("EXCLUDED_SUBJECT");
  });

  it("unauthorized sender never becomes a candidate (§39)", () => {
    const result = processMessage(
      snapshot(),
      message({ fromEmail: "phishing@bancolombia-seguro.example" }),
      { content: BODY, contentType: "text" },
    );
    // Body not needed: metadata gates reject first.
    expect(result.outcome).toBe("NOT_CANDIDATE");
    expect(result.reason).toBe("UNAUTHORIZED_SENDER");
    expect(result.needsBody).toBe(false);
  });

  it("needsBody only for authorized candidates (§49 — metadata first)", () => {
    const result = processMessage(snapshot(), message(), null);
    expect(result.needsBody).toBe(true);
    const unauthorized = processMessage(snapshot(), message({ fromEmail: "x@x.example" }), null);
    expect(unauthorized.needsBody).toBe(false);
  });

  it("missing template → REVIEW (strict mode, review policy)", () => {
    const result = processMessage(
      snapshot({ filterRules: [] }),
      message({ subject: "Correo cualquiera" }),
      { content: "texto sin coincidencias", contentType: "text" },
    );
    expect(result.outcome).toBe("REVIEW");
    expect(result.reason).toBe("NO_MATCHING_RULE");
  });

  it("missing required field → REVIEW (incomplete policy)", () => {
    const result = processMessage(
      snapshot({ extractionRules: [RULE_AMOUNT] }), // no DATE rule
      message(),
      { content: "Valor recibido: $50.000 sin fecha", contentType: "text" },
    );
    expect(result.outcome).toBe("REVIEW");
    expect(result.reason).toBe("REQUIRED_FIELD_MISSING");
  });

  it("ambiguous last digits across accounts → REVIEW, never auto-assign (§32)", () => {
    const second: TransactionBankAccount = { ...ACCOUNT, id: "acct2", name: "Ahorros ****1234 (2)" };
    const result = processMessage(
      snapshot({
        bankAccounts: [ACCOUNT, second],
        bankAccountEmails: [
          { bank_account_id: "acct1", email_connection_id: "conn1" },
          { bank_account_id: "acct2", email_connection_id: "conn1" },
        ],
      }),
      message(),
      { content: BODY, contentType: "text" },
    );
    expect(result.outcome).toBe("REVIEW");
    expect(result.reason).toBe("BANK_ACCOUNT_NOT_MATCHED");
    expect(result.bankAccountAmbiguous).toBe(true);
  });

  it("unparseable amount → REVIEW with INVALID_AMOUNT (§74)", () => {
    const badAmount: TransactionExtractionRule = { ...RULE_AMOUNT, pattern: "valor recibido: ([a-z]+)" };
    const result = processMessage(
      snapshot({ extractionRules: [badAmount, RULE_DATE] }),
      message(),
      { content: "Valor recibido: mucho\nFecha: 10/12/2026", contentType: "text" },
    );
    expect(result.outcome).toBe("REVIEW");
    expect(result.reason).toBe("INVALID_AMOUNT");
  });

  it("forwarded subject triggers authenticity review (§83)", () => {
    const result = processMessage(
      snapshot(),
      message({ subject: "Fwd: Transferencia recibida" }),
      { content: BODY, contentType: "text" },
    );
    expect(result.outcome).toBe("REVIEW");
    expect(result.reason).toBe("AUTHENTICATION_REVIEW_REQUIRED");
    expect(result.warnings.some((w) => w.includes("reenviado"))).toBe(true);
  });

  it("a single keyword alone never registers income — template needs its rules", () => {
    const emptyTemplate = { ...TEMPLATE, required_fields: [] };
    const result = processMessage(
      snapshot({ filterRules: [], templates: [emptyTemplate] }),
      message({ subject: "Abono" }),
      { content: "Abono", contentType: "text" },
    );
    // Strict mode: a template with no conditions never matches.
    expect(result.outcome).toBe("REVIEW");
    expect(result.movement).toBeNull();
  });

  it("invalid regex in extraction is recorded and never aborts the message (§44)", () => {
    const broken: TransactionExtractionRule = { ...RULE_DATE, pattern: "([unclosed" };
    const result = processMessage(
      snapshot({ extractionRules: [RULE_AMOUNT, broken, RULE_DIGITS], templates: [{ ...TEMPLATE, required_fields: ["AMOUNT"] }] }),
      message(),
      { content: BODY, contentType: "text" },
    );
    expect(result.regexErrors.length).toBeGreaterThan(0);
    // The rest of the pipeline still produced a movement.
    expect(result.movement?.amount).toBe("1250000.00");
  });

  it("HTML bodies are converted before rule evaluation", () => {
    const result = processMessage(
      snapshot(),
      message(),
      { content: `<p>Valor recibido: $250.000</p><p>Fecha: 09/12/2026</p><p>Cuenta *1234</p>`, contentType: "html" },
    );
    expect(result.movement?.amount).toBe("250000.00");
  });
});
