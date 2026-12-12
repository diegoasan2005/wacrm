// ============================================================
// Dynamic processing engine (spec §38–§47). EVERY decision input is
// a configuration row — no bank formats, senders, keywords or regex
// are hardcoded here.
//
// Pipeline (per message, §47):
//   metadata gates → sender check → (body) → content exclusions →
//   template identification → rules (AND/OR groups) → regex
//   extraction + transformations → required fields → amount/date
//   validation → bank account identification → scoped exclusions →
//   authenticity signals → movement draft (processed or review).
//
// The engine is PURE: it never touches the database. Callers (sync
// runner / simulator) load an EngineSnapshot, fetch bodies only for
// candidates, and persist results. An error in one message never
// aborts the batch (the runner isolates per message).
// ============================================================

import type {
  TransactionBank,
  TransactionBankAccount,
  TransactionExclusion,
  TransactionExtractionRule,
  TransactionFilterGroup,
  TransactionFilterRule,
  TransactionMovement,
  TransactionSender,
  TransactionSettings,
  TransactionTemplate,
} from "@/types/transactions";
import {
  ENGINE_LIMITS,
  applyTransformation,
  domainOf,
  htmlToText,
  isForwarded,
  matchOperator,
  normalizeEmail,
  normalizeSubject,
  normalizeText,
  parseAmount,
  parseDate,
  parseTime,
  safeRegex,
} from "./primitives";

export interface EngineSnapshot {
  settings: TransactionSettings;
  banks: TransactionBank[];
  bankAccounts: TransactionBankAccount[];
  senders: TransactionSender[];
  exclusions: TransactionExclusion[];
  filterRules: TransactionFilterRule[];
  filterGroups: TransactionFilterGroup[];
  extractionRules: TransactionExtractionRule[];
  templates: TransactionTemplate[];
  bankAccountEmails: Array<{ bank_account_id: string; email_connection_id: string }>;
}

export interface EngineMessageInput {
  connectionId: string;
  messageId: string;
  internetMessageId: string;
  fromEmail: string | null;
  fromName: string | null;
  toRecipients: string[];
  subject: string | null;
  receivedAt: string | null;
}

export type EngineOutcome =
  | "EXCLUDED"
  | "NOT_CANDIDATE"
  | "IGNORED"
  | "PROCESSED"
  | "REVIEW"
  | "ERROR";

export interface MovementDraft {
  movement_type: TransactionMovement["movement_type"];
  amount: string | null;
  currency: string;
  txn_date: string | null;
  txn_time: string | null;
  payer_name: string | null;
  payer_document: string | null;
  origin_bank: string | null;
  origin_account_masked: string | null;
  last_digits: string | null;
  reference: string | null;
  auth_number: string | null;
  description: string | null;
  bank_id: string | null;
  bank_account_id: string | null;
  processing_status: TransactionMovement["processing_status"];
  verification_status: TransactionMovement["verification_status"];
  review_reason: string | null;
}

export interface EngineResult {
  outcome: EngineOutcome;
  /** Technical reason code (spec §79). */
  reason: string | null;
  /** Human-readable detail — never raw email content. */
  reasonDetail: string | null;
  /** Metadata gates passed but the body hasn't been provided yet. */
  needsBody: boolean;
  extracted: Record<string, string>;
  movement: MovementDraft | null;
  warnings: string[];
  regexErrors: string[];
  templateId: string | null;
  templateVersion: number | null;
  bankAccountAmbiguous: boolean;
  trace: TraceStep[];
}

export interface TraceStep {
  step: string;
  ok: boolean;
  detail: string;
}

const REASONS = {
  EXCLUDED_EMAIL: "EXCLUDED_EMAIL",
  EXCLUDED_DOMAIN: "EXCLUDED_DOMAIN",
  EXCLUDED_SUBJECT: "EXCLUDED_SUBJECT",
  EXCLUDED_CONTENT: "EXCLUDED_CONTENT",
  UNAUTHORIZED_SENDER: "UNAUTHORIZED_SENDER",
  NO_MATCHING_RULE: "NO_MATCHING_RULE",
  NO_MATCHING_TEMPLATE: "NO_MATCHING_TEMPLATE",
  INVALID_REGEX: "INVALID_REGEX",
  REGEX_EXECUTION_LIMIT: "REGEX_EXECUTION_LIMIT",
  REQUIRED_FIELD_MISSING: "REQUIRED_FIELD_MISSING",
  AMBIGUOUS_EXTRACTION: "AMBIGUOUS_EXTRACTION",
  INVALID_AMOUNT: "INVALID_AMOUNT",
  BANK_ACCOUNT_NOT_MATCHED: "BANK_ACCOUNT_NOT_MATCHED",
  AUTHENTICATION_REVIEW_REQUIRED: "AUTHENTICATION_REVIEW_REQUIRED",
  PROCESSED: "PROCESSED",
} as const;

export function reasonLabel(reason: string): string {
  const labels: Record<string, string> = {
    EXCLUDED_EMAIL: "Correo excluido (dirección)",
    EXCLUDED_DOMAIN: "Correo excluido (dominio)",
    EXCLUDED_SUBJECT: "Correo excluido (asunto)",
    EXCLUDED_CONTENT: "Correo excluido (contenido)",
    UNAUTHORIZED_SENDER: "Remitente no autorizado",
    NO_MATCHING_RULE: "Sin regla que coincida",
    NO_MATCHING_TEMPLATE: "Sin plantilla que coincida",
    INVALID_REGEX: "Expresión regular inválida",
    REGEX_EXECUTION_LIMIT: "Límite de ejecución de expresiones regulares",
    REQUIRED_FIELD_MISSING: "Campo obligatorio faltante",
    AMBIGUOUS_EXTRACTION: "Extracción ambigua",
    INVALID_AMOUNT: "Valor inválido",
    BANK_ACCOUNT_NOT_MATCHED: "Cuenta bancaria no identificada",
    AUTHENTICATION_REVIEW_REQUIRED: "Requiere revisión de autenticidad",
    PROCESSED: "Procesado",
  };
  return labels[reason] ?? reason;
}

// ------------------------------------------------------------
// Scope helpers
// ------------------------------------------------------------

interface ScopeCtx {
  connectionId: string;
  bankId: string | null;
  templateId: string | null;
  bankAccountId: string | null;
}

function scopeApplies(
  row: { scope: string; bank_id: string | null; bank_account_id: string | null; email_connection_id: string | null; template_id: string | null },
  ctx: ScopeCtx,
): boolean {
  switch (row.scope) {
    case "GENERAL":
      return true;
    case "BANK":
      return !!row.bank_id && row.bank_id === ctx.bankId;
    case "BANK_ACCOUNT":
      return !!row.bank_account_id && row.bank_account_id === ctx.bankAccountId;
    case "EMAIL":
      return !!row.email_connection_id && row.email_connection_id === ctx.connectionId;
    case "TEMPLATE":
      return !!row.template_id && row.template_id === ctx.templateId;
    default:
      return false;
  }
}

// ------------------------------------------------------------
// Exclusions
// ------------------------------------------------------------

interface FieldValues {
  SENDER: string;
  SENDER_DOMAIN: string;
  RECIPIENT: string;
  SUBJECT: string;
  BODY: string;
  NORMALIZED_TEXT: string;
}

function evaluateExclusions(
  exclusions: TransactionExclusion[],
  values: FieldValues,
  ctx: ScopeCtx,
  budget: { remainingMs: number },
  trace: TraceStep[] | null,
): TransactionExclusion | null {
  const ordered = [...exclusions].sort((a, b) => a.priority - b.priority);
  for (const ex of ordered) {
    if (!ex.is_active) continue;
    if (!scopeApplies(ex, ctx)) continue;
    // Metadata-level exclusions can run before the body exists.
    if (!values.BODY && (ex.field === "BODY" || ex.field === "NORMALIZED_TEXT")) continue;
    const haystack =
      ex.field === "SENDER_DOMAIN" ? values.SENDER_DOMAIN : values[ex.field];
    if (!haystack) continue;
    const opts = {
      // Exclusions match loosely (case/accent-insensitive): a missing
      // an exclusion is far worse than a missed keyword case.
      caseSensitive: false,
      ignoreAccents: true,
      regexBudget: budget,
    };
    const { matches, regexError, budgetExceeded } = matchOperator(
      ex.operator,
      haystack,
      ex.value,
      opts,
    );
    if (regexError) {
      trace?.push({ step: `exclusión "${ex.name}"`, ok: true, detail: `regex inválida, se ignora (${regexError})` });
      continue;
    }
    if (budgetExceeded) {
      trace?.push({ step: `exclusión "${ex.name}"`, ok: true, detail: "presupuesto de regex agotado, se ignora" });
      continue;
    }
    if (matches) {
      trace?.push({ step: "exclusión", ok: false, detail: `coincide: "${ex.name}" (${ex.exclusion_type})` });
      return ex;
    }
  }
  return null;
}

function exclusionReason(ex: TransactionExclusion): { reason: string; detail: string } {
  switch (ex.field) {
    case "SENDER":
      return { reason: REASONS.EXCLUDED_EMAIL, detail: `Excluido por remitente: ${ex.name}` };
    case "SENDER_DOMAIN":
      return { reason: REASONS.EXCLUDED_DOMAIN, detail: `Excluido por dominio: ${ex.name}` };
    case "SUBJECT":
      return { reason: REASONS.EXCLUDED_SUBJECT, detail: `Excluido por asunto: ${ex.name}` };
    default:
      return { reason: REASONS.EXCLUDED_CONTENT, detail: `Excluido por contenido: ${ex.name}` };
  }
}

// ------------------------------------------------------------
// Authorized senders (spec §39)
// ------------------------------------------------------------

function findAuthorizedSender(
  senders: TransactionSender[],
  fromEmail: string,
): TransactionSender | null {
  const domain = domainOf(fromEmail);
  const ordered = [...senders]
    .filter((s) => s.is_active)
    .sort((a, b) => a.priority - b.priority);
  for (const s of ordered) {
    switch (s.match_type) {
      case "EXACT_EMAIL":
        if (s.email_address && normalizeEmail(s.email_address) === fromEmail) return s;
        break;
      case "DOMAIN":
        if (s.domain && domain === s.domain.toLowerCase()) return s;
        if (s.allow_subdomains && s.domain && domain.endsWith(`.${s.domain.toLowerCase()}`)) return s;
        break;
      case "SUBDOMAIN":
        // Explicit subdomain authorization — the exact subdomain
        // (or its own children) must match.
        if (s.domain && (domain === s.domain.toLowerCase() || domain.endsWith(`.${s.domain.toLowerCase()}`))) return s;
        break;
      case "PATTERN": {
        if (!s.pattern) break;
        const run = safeRegex(s.pattern, fromEmail, { remainingMs: 50 });
        if (!run.error && run.matched) return s;
        break;
      }
    }
  }
  return null;
}

// ------------------------------------------------------------
// Template identification + rule groups
// ------------------------------------------------------------

function fieldValuesFor(
  message: EngineMessageInput,
  text: { body: string; normalized: string },
): FieldValues {
  return {
    SENDER: normalizeEmail(message.fromEmail),
    SENDER_DOMAIN: domainOf(normalizeEmail(message.fromEmail)),
    RECIPIENT: message.toRecipients.join(" "),
    SUBJECT: normalizeSubject(message.subject),
    BODY: text.body,
    NORMALIZED_TEXT: text.normalized,
  };
}

interface RuleEval {
  passed: boolean;
  regexError?: string;
  budgetExceeded?: boolean;
}

function evalRule(
  rule: Pick<TransactionFilterRule, "field" | "operator" | "value" | "case_sensitive" | "ignore_accents" | "name">,
  values: FieldValues,
  budget: { remainingMs: number },
  trace: TraceStep[] | null,
): RuleEval {
  if (!values.BODY && (rule.field === "BODY" || rule.field === "NORMALIZED_TEXT")) {
    // Rule needs the body; caller guarantees body presence here.
    return { passed: false };
  }
  const haystack = rule.field === "SENDER_DOMAIN" ? values.SENDER_DOMAIN : values[rule.field];
  const { matches, regexError, budgetExceeded } = matchOperator(
    rule.operator,
    haystack ?? "",
    rule.value,
    {
      caseSensitive: rule.case_sensitive,
      ignoreAccents: rule.ignore_accents,
      regexBudget: budget,
    },
  );
  if (trace && (regexError || budgetExceeded)) {
    trace.push({
      step: `regla "${rule.name}"`,
      ok: false,
      detail: regexError ?? "presupuesto de regex agotado",
    });
  }
  return { passed: matches, regexError, budgetExceeded };
}

/** Global conditions (template-less inclusion/classification rules)
 *  AND template-specific rules AND template groups. */
function templateMatches(
  template: TransactionTemplate,
  snapshot: EngineSnapshot,
  values: FieldValues,
  ctx: ScopeCtx,
  budget: { remainingMs: number },
  trace: TraceStep[] | null,
): boolean {
  const strict = snapshot.settings.strict_mode;

  const globals = snapshot.filterRules.filter(
    (r) =>
      r.is_active &&
      !r.template_id &&
      !r.group_id &&
      (r.rule_type === "INCLUSION" || r.rule_type === "CLASSIFICATION") &&
      scopeApplies(r, { ...ctx, bankId: template.bank_id, templateId: template.id }),
  );
  const direct = snapshot.filterRules.filter(
    (r) => r.is_active && r.template_id === template.id && !r.group_id,
  );
  const groups = snapshot.filterGroups.filter((g) => g.is_active && g.template_id === template.id);

  if (strict && globals.length === 0 && direct.length === 0 && groups.length === 0) {
    return false; // a template with no conditions never auto-matches
  }

  for (const rule of globals) {
    const r = evalRule(rule, values, budget, trace);
    if (r.budgetExceeded || r.regexError) return false;
    if (!r.passed) {
      trace?.push({ step: "regla global", ok: false, detail: rule.name });
      return false;
    }
  }
  for (const rule of direct) {
    const r = evalRule(rule, values, budget, trace);
    if (r.budgetExceeded || r.regexError) return false;
    if (!r.passed) {
      trace?.push({ step: `regla "${rule.name}"`, ok: false, detail: "no cumple" });
      return false;
    }
  }
  for (const group of groups) {
    const rules = snapshot.filterRules.filter((r) => r.is_active && r.group_id === group.id);
    if (rules.length === 0) continue;
    let anyBudget = false;
    const results = rules.map((rule) => {
      const r = evalRule(rule, values, budget, trace);
      if (r.budgetExceeded || r.regexError) anyBudget = true;
      return r.passed;
    });
    if (anyBudget) return false;
    const groupPassed =
      group.logic === "AND" ? results.every(Boolean) : results.some(Boolean);
    if (!groupPassed) {
      trace?.push({
        step: `grupo "${group.name}"`,
        ok: false,
        detail: `lógica ${group.logic}`,
      });
      return false;
    }
  }
  return true;
}

// ------------------------------------------------------------
// Main entry
// ------------------------------------------------------------

export interface ProcessOptions {
  /** Include a step-by-step trace (simulator). */
  withTrace?: boolean;
}

export function processMessage(
  snapshot: EngineSnapshot,
  message: EngineMessageInput,
  body: { content: string; contentType: string } | null,
  opts: ProcessOptions = {},
): EngineResult {
  const trace: TraceStep[] = opts.withTrace ? [] : [];
  const budget = { remainingMs: ENGINE_LIMITS.regexBudgetMs };
  const base: EngineResult = {
    outcome: "IGNORED",
    reason: null,
    reasonDetail: null,
    needsBody: false,
    extracted: {},
    movement: null,
    warnings: [],
    regexErrors: [],
    templateId: null,
    templateVersion: null,
    bankAccountAmbiguous: false,
    trace,
  };

  const fromEmail = normalizeEmail(message.fromEmail);
  const valuesNoBody = fieldValuesFor(message, { body: "", normalized: "" });

  // 1. Metadata exclusions — absolute priority, before any body fetch.
  const metaScope: ScopeCtx = {
    connectionId: message.connectionId,
    bankId: null,
    templateId: null,
    bankAccountId: null,
  };
  const metaEx = evaluateExclusions(snapshot.exclusions, valuesNoBody, metaScope, budget, trace);
  if (metaEx) {
    const { reason, detail } = exclusionReason(metaEx);
    return { ...base, outcome: "EXCLUDED", reason, reasonDetail: detail };
  }

  // 2. Authorized sender gate — SKIPPED when the account trusts its
  // folder (trust_folder_content): the mailbox rule that files mail
  // into the dedicated folder is the filter (owner's explicit choice).
  // Default OFF: a bank name in the address is never enough.
  let sender: TransactionSender | null = null;
  if (snapshot.settings.trust_folder_content) {
    trace.push({ step: "remitente", ok: true, detail: "confianza de carpeta activa — remitente no requerido" });
  } else {
    sender = fromEmail ? findAuthorizedSender(snapshot.senders, fromEmail) : null;
    if (!sender) {
      trace.push({ step: "remitente", ok: false, detail: "sin remitente autorizado que coincida" });
      return { ...base, outcome: "NOT_CANDIDATE", reason: REASONS.UNAUTHORIZED_SENDER };
    }
    trace.push({ step: "remitente", ok: true, detail: `autorizado: ${sender.name}` });
  }

  // 3. Body required for everything below.
  if (!body) {
    return { ...base, outcome: "NOT_CANDIDATE", reason: null, needsBody: true };
  }
  const bodyText = body.contentType === "html" ? htmlToText(body.content) : body.content.slice(0, ENGINE_LIMITS.maxEvalTextLength);
  const values = fieldValuesFor(message, {
    body: bodyText,
    normalized: normalizeText(bodyText),
  });

  // 4. Content exclusions.
  const contentEx = evaluateExclusions(snapshot.exclusions, values, metaScope, budget, trace);
  if (contentEx) {
    const { reason, detail } = exclusionReason(contentEx);
    return { ...base, outcome: "EXCLUDED", reason, reasonDetail: detail };
  }

  // 5. Template identification (priority order).
  const relatedAccountIds = new Set(
    snapshot.bankAccountEmails
      .filter((r) => r.email_connection_id === message.connectionId)
      .map((r) => r.bank_account_id),
  );
  const relatedBankIds = new Set(
    snapshot.bankAccounts
      .filter((a) => relatedAccountIds.has(a.id))
      .map((a) => a.bank_id),
  );
  const candidates = snapshot.templates
    .filter((t) => t.status === "ACTIVE")
    .filter((t) => !t.bank_id || relatedBankIds.has(t.bank_id))
    .sort((a, b) => a.priority - b.priority);
  const winning = candidates.find((t) =>
    templateMatches(t, snapshot, values, metaScope, budget, trace),
  );
  if (!winning) {
    trace.push({ step: "plantilla", ok: false, detail: "ninguna plantilla activa coincide" });
    const reason =
      candidates.length === 0 ? REASONS.NO_MATCHING_TEMPLATE : REASONS.NO_MATCHING_RULE;
    const ignore =
      !snapshot.settings.strict_mode && snapshot.settings.unidentified_policy === "IGNORE";
    return {
      ...base,
      outcome: ignore ? "IGNORED" : "REVIEW",
      reason,
      reasonDetail: ignore ? "Movimiento no identificado (política: ignorar)" : "Ninguna plantilla activa coincidió",
      regexErrors: trace.filter((s) => !s.ok && s.detail.includes("regex")).map((s) => s.detail),
    };
  }
  trace.push({ step: "plantilla", ok: true, detail: `${winning.name} (v${winning.version})` });

  const ctxWithTemplate: ScopeCtx = {
    ...metaScope,
    // sender is null in trust-folder mode — the template's bank wins.
    bankId: winning.bank_id ?? sender?.bank_id ?? null,
    templateId: winning.id,
  };

  // 6. Scoped exclusions for bank/template — re-check with context.
  const scopedEx = evaluateExclusions(snapshot.exclusions, values, ctxWithTemplate, budget, trace);
  if (scopedEx) {
    const { reason, detail } = exclusionReason(scopedEx);
    return { ...base, outcome: "EXCLUDED", reason, reasonDetail: detail };
  }

  // 7. Regex extraction + transformations (priority order).
  const extracted: Record<string, string> = {};
  const targetSources: Record<string, TransactionExtractionRule> = {};
  const perTarget: Record<string, Set<string>> = {};
  const regexRules = snapshot.extractionRules
    .filter(
      (r) =>
        r.is_active &&
        (!r.template_id || r.template_id === winning.id) &&
        (!r.bank_id || r.bank_id === ctxWithTemplate.bankId),
    )
    .sort((a, b) => a.priority - b.priority)
    .slice(0, ENGINE_LIMITS.maxRegexRulesPerMessage);

  for (const rule of regexRules) {
    const haystack =
      rule.source_field === "SUBJECT" ? values.SUBJECT : rule.source_field === "BODY" ? values.BODY : values.NORMALIZED_TEXT;
    const run = safeRegex(rule.pattern, haystack, budget, {
      captureGroup: rule.capture_group,
    });
    if (run.error) {
      base.regexErrors.push(`${rule.name}: ${run.error}`);
      trace.push({ step: `regex "${rule.name}"`, ok: false, detail: run.error });
      continue;
    }
    if (run.budgetExceeded) {
      base.regexErrors.push(`${rule.name}: presupuesto agotado`);
      trace.push({ step: `regex "${rule.name}"`, ok: false, detail: "presupuesto agotado" });
      continue;
    }
    trace.push({
      step: `regex "${rule.name}"`,
      ok: run.matched,
      detail: run.matched ? `captura: ${(run.capture ?? "").slice(0, 60)}` : "sin coincidencia",
    });
    if (!run.matched || run.capture === null || run.capture === "") continue;
    const transformed = applyTransformation(rule.transformation, run.capture, rule);
    if (!transformed) continue;
    (perTarget[rule.target_field] ??= new Set()).add(transformed);
    if (!targetSources[rule.target_field]) targetSources[rule.target_field] = rule;
  }

  for (const [target, set] of Object.entries(perTarget)) {
    if (set.size > 1) {
      trace.push({ step: `campo ${target}`, ok: false, detail: `${set.size} valores distintos — ambiguo` });
      return {
        ...base,
        outcome: snapshot.settings.incomplete_policy === "IGNORE" ? "IGNORED" : "REVIEW",
        reason: REASONS.AMBIGUOUS_EXTRACTION,
        reasonDetail: `El campo ${target} produjo ${set.size} valores distintos`,
        extracted,
        templateId: winning.id,
        templateVersion: winning.version,
      };
    }
    extracted[target] = [...set][0];
  }

  // 8. Required fields.
  const missing = (winning.required_fields ?? []).filter((f) => !extracted[f]);
  if (missing.length > 0) {
    trace.push({ step: "campos obligatorios", ok: false, detail: `faltan: ${missing.join(", ")}` });
    const ignore = snapshot.settings.incomplete_policy === "IGNORE";
    return {
      ...base,
      outcome: ignore ? "IGNORED" : "REVIEW",
      reason: REASONS.REQUIRED_FIELD_MISSING,
      reasonDetail: ignore ? "Información incompleta (política: ignorar)" : `Faltan campos: ${missing.join(", ")}`,
      extracted,
      templateId: winning.id,
      templateVersion: winning.version,
    };
  }

  // 9. Amount validation (exact decimal, never float). The rule's
  // transformation may have ALREADY normalized the value (CURRENCY_CO
  // etc.) — re-parsing a normalized decimal through COP_ES thousands
  // logic would corrupt it (".00" are not thousands).
  let amount: string | null = null;
  const amountRaw = extracted.AMOUNT;
  if (amountRaw) {
    if (/^\d+(\.\d{1,2})?$/.test(amountRaw)) {
      amount = amountRaw;
    } else {
      const source = targetSources.AMOUNT;
      amount = parseAmount(amountRaw, source?.expected_format ?? "COP_ES");
    }
  }
  if (!amount) {
    trace.push({ step: "valor", ok: false, detail: "no se pudo interpretar el valor" });
    return {
      ...base,
      outcome: "REVIEW",
      reason: REASONS.INVALID_AMOUNT,
      reasonDetail: "El valor extraído no es interpretable",
      extracted,
      templateId: winning.id,
      templateVersion: winning.version,
    };
  }

  // 10. Bank account identification (spec §32: never auto-assign on
  // ambiguity; a single related account is unambiguous).
  const digits = (extracted.LAST_DIGITS ?? extracted.DEST_ACCOUNT ?? "").replace(/\D/g, "").slice(-4);
  const relatedAccounts = snapshot.bankAccounts.filter((a) => relatedAccountIds.has(a.id) && a.is_active);
  let bankAccountId: string | null = null;
  let ambiguous = false;
  if (digits) {
    const matches = relatedAccounts.filter((a) => a.last_digits === digits);
    if (matches.length === 1) bankAccountId = matches[0].id;
    else if (matches.length > 1) ambiguous = true;
  }
  if (!bankAccountId && !ambiguous && relatedAccounts.length === 1) {
    bankAccountId = relatedAccounts[0].id;
  }
  if (!bankAccountId) {
    trace.push({
      step: "cuenta destino",
      ok: false,
      detail: ambiguous ? "varias cuentas posibles — ambiguo" : "sin cuenta relacionada que coincida",
    });
    return {
      ...base,
      outcome: "REVIEW",
      reason: REASONS.BANK_ACCOUNT_NOT_MATCHED,
      reasonDetail: ambiguous
        ? "Varias cuentas bancarias coinciden con los últimos dígitos"
        : "No se identificó la cuenta bancaria destino",
      extracted,
      templateId: winning.id,
      templateVersion: winning.version,
      bankAccountAmbiguous: ambiguous,
    };
  }
  const account = relatedAccounts.find((a) => a.id === bankAccountId)!;

  // 11. Authenticity signals (§83): sender + template already
  // matched; a forwarded subject goes to review.
  const warnings: string[] = [];
  let needsAuthReview = false;
  if (message.subject && isForwarded(message.subject)) {
    warnings.push("El asunto parece reenviado (FW/FWD/RE) — requiere revisión");
    needsAuthReview = true;
  }

  const reviewReason = needsAuthReview ? REASONS.AUTHENTICATION_REVIEW_REQUIRED : null;
  trace.push({ step: "resultado", ok: true, detail: `${winning.movement_type} por ${amount} ${extracted.CURRENCY ?? snapshot.settings.currency}` });

  const draft: MovementDraft = {
    movement_type: winning.movement_type === "NO_IDENTIFICADO" ? "OTRO_INGRESO" : winning.movement_type,
    amount,
    currency: extracted.CURRENCY ?? snapshot.settings.currency,
    txn_date: extracted.DATE ? parseDate(extracted.DATE) : null,
    txn_time: extracted.TIME ? parseTime(extracted.TIME) : null,
    payer_name: extracted.PAYER_NAME ?? null,
    payer_document: extracted.PAYER_DOCUMENT ?? null,
    origin_bank: extracted.ORIGIN_BANK ?? null,
    origin_account_masked: extracted.ORIGIN_ACCOUNT ?? null,
    last_digits: digits || null,
    reference: extracted.REFERENCE ?? extracted.RECEIPT_NUMBER ?? extracted.AUTH_NUMBER ?? null,
    auth_number: extracted.AUTH_NUMBER ?? null,
    description: extracted.DESCRIPTION ?? normalizeSubject(message.subject),
    bank_id: account.bank_id,
    bank_account_id: bankAccountId,
    processing_status: needsAuthReview ? "REVIEW_REQUIRED" : "PROCESSED",
    verification_status: "DETECTED",
    review_reason: reviewReason,
  };

  if (!draft.txn_date) {
    warnings.push("Sin fecha efectiva identificada — se conserva la condición (no se usa la fecha del correo)");
  }

  return {
    ...base,
    outcome: needsAuthReview ? "REVIEW" : "PROCESSED",
    reason: reviewReason ?? REASONS.PROCESSED,
    reasonDetail: reviewReason ? "Movimiento registrado pero requiere revisión de autenticidad" : "Movimiento procesado",
    extracted,
    movement: draft,
    warnings,
    templateId: winning.id,
    templateVersion: winning.version,
    bankAccountAmbiguous: false,
  };
}
