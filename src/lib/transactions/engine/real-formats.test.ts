import { describe, expect, it } from "vitest";

import { processMessage, type EngineSnapshot } from "./engine";
import type {
  TransactionBank,
  TransactionBankAccount,
  TransactionExtractionRule,
  TransactionFilterRule,
  TransactionSender,
  TransactionSettings,
  TransactionTemplate,
} from "@/types/transactions";

// ============================================================
// REAL Bancolombia notification formats (owner-provided 2026-12-12,
// names replaced with synthetic ones — structure preserved):
//
//  #1 "Bancolombia: CARLOS, recibiste una transferencia de MARIA
//      FERNANDA LOPEZ por $385,000.00 en tu cuenta *8511 conectada a
//      la llave 1087985245 el 11/12/26 a las 19:11. Con llaves es de
//      una y gratis. Dudas al 018000912345."
//  #2 "Bancolombia: Recibiste una transferencia por $55,000 de ANA
//      TORRES en tu cuenta **8511, el 10/12/2026 a las 11:08. Si
//      tienes dudas, hablemos: 018000931987. Siempre a tu lado."
//
// Mirrors the seed's recommended rule set (COP_EN amounts, dd/mm/yy
// dates, two payer positions, llave as reference).
// ============================================================

function settings(): TransactionSettings {
  return {
    id: "s1", account_id: "acc1", processing_enabled: true, auto_sync_enabled: true,
    timezone: "America/Bogota", currency: "COP", import_from_date: null,
    max_messages_per_run: 200, max_retries: 3, max_run_minutes: 10,
    store_excluded_content: false, store_candidate_content: false,
    strict_mode: true, trust_folder_content: false, duplicate_policy: "REVIEW", unidentified_policy: "REVIEW",
    incomplete_policy: "REVIEW", notifications_enabled: true, auto_verify: false,
    auto_reconcile: false, retention_days: null, created_at: "", updated_at: "",
  };
}

const BANK: TransactionBank = {
  id: "bank1", account_id: "acc1", code: "BANCOLOMBIA", name: "Bancolombia", short_name: null,
  country: "CO", currency: "COP", website: null, logo_url: null, color: null, description: null,
  is_active: true, created_at: "", updated_at: "",
};

const ACCOUNT: TransactionBankAccount = {
  id: "acct1", account_id: "acc1", bank_id: "bank1", internal_code: "", name: "Ahorros ****8511",
  type: "AHORROS", holder_name: "Titular", holder_document: null, last_digits: "8511",
  masked_number: "****8511", currency: "COP", process_from_date: null, notes: null,
  is_active: true, created_at: "", updated_at: "",
};

const SENDER: TransactionSender = {
  id: "snd1", account_id: "acc1", name: "Bancolombia (dominio oficial)", description: null,
  email_address: null, domain: "bancolombia.com.co", match_type: "DOMAIN",
  pattern: null, allow_subdomains: true, bank_id: "bank1", email_connection_id: null,
  priority: 100, is_active: true, created_at: "", updated_at: "",
};

const TEMPLATE: TransactionTemplate = {
  id: "tmpl1", account_id: "acc1", name: "Bancolombia — Notificación de ingreso (base)", description: null,
  bank_id: "bank1", movement_type: "TRANSFERENCIA_RECIBIDA", required_fields: ["AMOUNT"],
  status: "ACTIVE", version: 1, priority: 100, published_at: null, created_at: "", updated_at: "",
};

const RULE_SUBJECT: TransactionFilterRule = {
  id: "rule1", account_id: "acc1", group_id: null, name: "Es una notificación de ingreso", description: null,
  scope: "GENERAL", bank_id: null, bank_account_id: null, email_connection_id: null, template_id: null,
  field: "NORMALIZED_TEXT", operator: "REGEX", value: "recibiste|transferencia recibida|consignaci(o|ó)n|abono",
  case_sensitive: false, ignore_accents: true, rule_type: "INCLUSION", priority: 100, is_active: true,
  created_at: "", updated_at: "",
};

const base = {
  id: "x", account_id: "acc1", name: "x", description: null, bank_id: null, template_id: "tmpl1",
  source_field: "BODY" as const, flags: "", capture_group: 1, expected_format: "PLAIN" as const,
  is_required: false, priority: 100, is_active: true, version: 1, created_at: "", updated_at: "",
};

const REAL_RULES: TransactionExtractionRule[] = [
  { ...base, id: "r1", name: "Valor (por $…)", target_field: "AMOUNT", pattern: "por\\s+\\$?\\s*([\\d.,]+)", data_type: "AMOUNT", expected_format: "COP_EN", transformation: "CURRENCY_INT", is_required: true },
  { ...base, id: "r2", name: "Fecha (el dd/mm/aa)", target_field: "DATE", pattern: "\\bel\\s+(\\d{1,2}/\\d{1,2}/\\d{2,4})", data_type: "DATE", transformation: "DATE_CONVERT", priority: 110 },
  { ...base, id: "r3", name: "Hora (a las HH:mm)", target_field: "TIME", pattern: "(?:hora|a\\s+las)\\s*:?\\s*(\\d{1,2}:\\d{2}(?::\\d{2})?)", data_type: "TIME", transformation: "TIME_CONVERT", priority: 110 },
  { ...base, id: "r4", name: "Cuenta (*8511)", target_field: "LAST_DIGITS", pattern: "(?:cuenta|terminada\\s+en)\\s*:?\\s*[*Xx\\s]*(\\d{4})\\b", data_type: "TEXT", transformation: "NONE", priority: 120 },
  { ...base, id: "r5", name: "Llave (referencia)", target_field: "REFERENCE", pattern: "llave\\s*:?\\s*(\\d+)", data_type: "TEXT", transformation: "NONE", priority: 130 },
  { ...base, id: "r6", name: "Cliente (transferencia de … por $)", target_field: "PAYER_NAME", pattern: "transferencia\\s+de\\s+([^,\\r\\n]+?)\\s+por\\s+\\$", data_type: "TEXT", transformation: "TRIM", priority: 140 },
  { ...base, id: "r7", name: "Cliente (por $X de … en tu cuenta)", target_field: "PAYER_NAME", pattern: "\\$\\s?[\\d.,]+\\s+de\\s+([^,\\r\\n]+?)\\s+en\\s+tu\\s+cuenta", data_type: "TEXT", transformation: "TRIM", priority: 141 },
];

function snapshot(): EngineSnapshot {
  return {
    settings: settings(),
    banks: [BANK],
    bankAccounts: [ACCOUNT],
    senders: [SENDER],
    exclusions: [],
    filterRules: [RULE_SUBJECT],
    filterGroups: [],
    extractionRules: REAL_RULES,
    templates: [TEMPLATE],
    bankAccountEmails: [{ bank_account_id: "acct1", email_connection_id: "conn1" }],
  };
}

function message(subject: string) {
  return {
    connectionId: "conn1",
    messageId: "msg",
    internetMessageId: "<m@test>",
    fromEmail: "notificaciones@bancolombia.com.co",
    fromName: "Bancolombia",
    toRecipients: ["usuario@hotmail.com"],
    subject,
    receivedAt: "2026-12-11T19:11:00Z",
  };
}

const BODY_1 =
  "Bancolombia: CARLOS, recibiste una transferencia de MARIA FERNANDA LOPEZ por $385,000.00 en tu cuenta *8511 conectada a la llave 1087985245 el 11/12/26 a las 19:11. Con llaves es de una y gratis. Dudas al 018000912345.";

const BODY_2 =
  "Bancolombia: Recibiste una transferencia por $55,000 de ANA TORRES en tu cuenta **8511, el 10/12/2026 a las 11:08. Si tienes dudas, hablemos: 018000931987. Siempre a tu lado.";

describe("engine — REAL Bancolombia formats (owner-validated)", () => {
  it("format #1: transferencia de NOMBRE por $X, cuenta *8511, llave, fecha dd/mm/yy", () => {
    const result = processMessage(snapshot(), message("Transferencia recibida"), { content: BODY_1, contentType: "text" });
    expect(result.outcome).toBe("PROCESSED");
    expect(result.movement?.amount).toBe("385000.00");
    expect(result.movement?.payer_name).toBe("MARIA FERNANDA LOPEZ");
    expect(result.movement?.txn_date).toBe("2026-12-11");
    expect(result.movement?.txn_time).toBe("19:11:00");
    expect(result.movement?.reference).toBe("1087985245");
    expect(result.movement?.bank_account_id).toBe("acct1");
    expect(result.extracted.LAST_DIGITS).toBe("8511");
  });

  it("format #2: por $X de NOMBRE en tu cuenta, cuenta **8511, fecha dd/mm/yyyy", () => {
    const result = processMessage(snapshot(), message("Transferencia recibida"), { content: BODY_2, contentType: "text" });
    expect(result.outcome).toBe("PROCESSED");
    expect(result.movement?.amount).toBe("55000.00");
    expect(result.movement?.payer_name).toBe("ANA TORRES");
    expect(result.movement?.txn_date).toBe("2026-12-10");
    expect(result.movement?.txn_time).toBe("11:08:00");
    expect(result.movement?.reference).toBeNull();
    expect(result.movement?.bank_account_id).toBe("acct1");
  });

  it("HTML variant keeps extracting (Hotmail renders rich text)", () => {
    const html =
      "<div>Bancolombia: CARLOS, recibiste una transferencia de MARIA FERNANDA LOPEZ por $385,000.00 en tu cuenta *8511 conectada a la llave 1087985245 el 11/12/26 a las 19:11.</div>";
    const result = processMessage(snapshot(), message("Transferencia recibida"), { content: html, contentType: "html" });
    expect(result.movement?.amount).toBe("385000.00");
    expect(result.movement?.payer_name).toBe("MARIA FERNANDA LOPEZ");
  });

  it("incoming payments in a 4-digit-year date still parse (10/12/2026)", () => {
    const result = processMessage(snapshot(), message("Transferencia recibida"), { content: BODY_2, contentType: "text" });
    expect(result.movement?.txn_date).toBe("2026-12-10");
  });

  it("trust_folder_content processes WITHOUT any authorized sender (dedicated-folder workflow)", () => {
    const snap = snapshot();
    snap.settings = { ...snap.settings, trust_folder_content: true };
    const result = processMessage(snap, message("Transferencia recibida"), { content: BODY_1, contentType: "text" });
    expect(result.outcome).toBe("PROCESSED");
    expect(result.movement?.amount).toBe("385000.00");
  });

  it("default posture unchanged: an unknown sender is still rejected without trust mode", () => {
    const snap = snapshot();
    snap.senders = []; // no authorized senders at all
    const result = processMessage(snap, message("Transferencia recibida"), { content: BODY_1, contentType: "text" });
    expect(result.outcome).toBe("NOT_CANDIDATE");
    expect(result.reason).toBe("UNAUTHORIZED_SENDER");
  });
});
