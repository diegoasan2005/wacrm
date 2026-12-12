// ============================================================
// Engine primitives: normalization, safe operator matching, ReDoS-
// guarded regex evaluation, and the closed transformation catalog.
// Pure functions only — the pipeline composes them (engine.ts).
// ============================================================

import type { ExtractionTransformation, TransactionExtractionRule } from "@/types/transactions";

// ------------------------------------------------------------
// Limits (spec §44): every externally-supplied text and pattern is
// capped before it reaches a regex engine.
// ------------------------------------------------------------
export const ENGINE_LIMITS = {
  /** Max characters of message text evaluated by any rule. */
  maxEvalTextLength: 100_000,
  /** Max regex pattern length (DB CHECK re-enforces at 500). */
  maxPatternLength: 500,
  /** Max regex rules evaluated per message. */
  maxRegexRulesPerMessage: 200,
  /** Regex execution budget per message (ms) across all rules. */
  regexBudgetMs: 500,
} as const;

// ------------------------------------------------------------
// Normalization
// ------------------------------------------------------------

const HTML_BLOCK_TAGS = /<\/?(p|div|br|tr|li|table|h[1-6])[^>]*>/gi;

/** Safe HTML → text: strips style/script, block tags become
 *  newlines, remaining tags are removed, common entities decoded.
 *  No remote content is fetched, no links followed (§49). */
export function htmlToText(html: string): string {
  const capped = html.slice(0, ENGINE_LIMITS.maxEvalTextLength);
  return capped
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(HTML_BLOCK_TAGS, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => {
      const n = Number(code);
      return n >= 32 && n <= 0xffff ? String.fromCodePoint(n) : " ";
    });
}

/** Unicode NFD accent stripping — handles upper and lower case
 *  (É→E, ñ→n, á→a…). */
export function stripAccents(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function normalizeEmail(email: string | null): string {
  return (email ?? "").trim().toLowerCase();
}

export function domainOf(email: string): string {
  const at = email.lastIndexOf("@");
  return at === -1 ? "" : email.slice(at + 1).toLowerCase();
}

export function normalizeSubject(subject: string | null): string {
  return (subject ?? "").replace(/\s+/g, " ").trim();
}

/** Normalized full text: trimmed + whitespace-collapsed + accent-
 *  stripped + lowercased — the comparison form for rules with
 *  case/accent insensitivity. */
export function normalizeText(text: string): string {
  return stripAccents(text).toLowerCase().replace(/\s+/g, " ").trim();
}

export function isForwarded(subject: string): boolean {
  return /^(fw|fwd|rv|re)\s*:/i.test(normalizeSubject(subject));
}

// ------------------------------------------------------------
// Operator matching
// ------------------------------------------------------------

export interface MatchOptions {
  caseSensitive: boolean;
  ignoreAccents: boolean;
  regexBudget: { remainingMs: number };
}

/** Prepare both haystack and needle for the rule's case/accent
 *  sensitivity configuration. */
function sensitize(text: string, opts: MatchOptions): string {
  let out = text;
  if (opts.ignoreAccents) out = stripAccents(out);
  if (!opts.caseSensitive) out = out.toLowerCase();
  return out;
}

/**
 * Evaluate one text operator. Returns false (not an error) when the
 * regex budget is exhausted — the message just fails this rule and
 * the run marks the rule as skipped.
 */
export function matchOperator(
  operator: string,
  value: string,
  expected: string,
  opts: MatchOptions,
): { matches: boolean; regexError?: string; budgetExceeded?: boolean } {
  switch (operator) {
    case "CONTAINS":
    case "NOT_CONTAINS": {
      const m = sensitize(value, opts).includes(sensitize(expected, opts));
      return { matches: operator === "CONTAINS" ? m : !m };
    }
    case "EQUALS":
    case "NOT_EQUALS": {
      const m = sensitize(value, opts) === sensitize(expected, opts);
      return { matches: operator === "EQUALS" ? m : !m };
    }
    case "STARTS_WITH": {
      const m = sensitize(value, opts).startsWith(sensitize(expected, opts));
      return { matches: m };
    }
    case "ENDS_WITH": {
      const m = sensitize(value, opts).endsWith(sensitize(expected, opts));
      return { matches: m };
    }
    case "REGEX":
    case "NOT_REGEX": {
      const run = safeRegex(expected, value, opts.regexBudget, {
        caseSensitive: opts.caseSensitive,
      });
      if (run.error) return { matches: false, regexError: run.error };
      if (run.budgetExceeded) return { matches: false, budgetExceeded: true };
      const m = run.matched;
      return { matches: operator === "REGEX" ? m : !m };
    }
    case "DOMAIN_MATCH": {
      // Whole-domain (or explicit subdomain) equality — never a
      // loose "domain contains" fragment match (§39).
      const needle = sensitize(expected, opts);
      const hay = sensitize(value, opts);
      return { matches: hay === needle || hay.endsWith(`.${needle}`) };
    }
    default:
      return { matches: false, regexError: `Operador desconocido: ${operator}` };
  }
}

// ------------------------------------------------------------
// Safe regex (spec §44)
// ------------------------------------------------------------

/** Heuristic rejection of catastrophic quantifier nesting before
 *  execution — not a formal ReDoS proof, but blocks the classic
 *  (a+)+ / (a|a)* shapes that blow up linear-ish inputs. */
export function looksCatastrophic(pattern: string): boolean {
  const p = stripAccents(pattern);
  if (p.length > ENGINE_LIMITS.maxPatternLength) return true;
  if (/(\.[*+{]\s*){3,}/.test(p)) return true;
  // Quantifier immediately after a group whose body ends quantified:
  // (a+)+, (?:\d+)*, (a{2,})+ …
  if (/\([^()]*[+*]\)[+*{]/.test(p)) return true;
  // Triple unbounded wildcards back to back.
  if (/([^\\][*+]\s*){3}/.test(p)) return true;
  return false;
}

export interface RegexRunResult {
  matched: boolean;
  capture: string | null;
  error?: string;
  budgetExceeded?: boolean;
  elapsedMs: number;
}

/**
 * Execute a pattern against `input` with hard guards:
 *   - syntax validation (no throw leaks),
 *   - catastrophic-pattern rejection,
 *   - input length cap,
 *   - a shared per-message time budget checked BEFORE each run
 *     (Node cannot interrupt a single regex mid-flight; the caps
 *     make any individual run practically bounded).
 */
export function safeRegex(
  pattern: string,
  input: string,
  budget: { remainingMs: number },
  opts: { caseSensitive?: boolean; captureGroup?: number } = {},
): RegexRunResult {
  const started = Date.now();
  try {
    if (pattern.length > ENGINE_LIMITS.maxPatternLength) {
      return { matched: false, capture: null, error: "REGEX_TOO_LONG", elapsedMs: 0 };
    }
    if (looksCatastrophic(pattern)) {
      return { matched: false, capture: null, error: "REGEX_CATASTROPHIC", elapsedMs: 0 };
    }
    if (budget.remainingMs <= 0) {
      return { matched: false, capture: null, budgetExceeded: true, elapsedMs: 0 };
    }
    if (input.length > ENGINE_LIMITS.maxEvalTextLength) {
      input = input.slice(0, ENGINE_LIMITS.maxEvalTextLength);
    }
    let flags = "s"; // dotAll: bank emails span lines
    if (!opts.caseSensitive) flags += "i";
    // NOTE: engine flags from the rule (m, u…) could be added here
    // after validation; the CRUD validates them against ^[gimsuvxy]*$.
    const re = new RegExp(pattern, flags);
    const m = re.exec(input);
    const group = opts.captureGroup ?? 1;
    const capture = m && m[group] !== undefined ? m[group] : m ? m[0] : null;
    return { matched: Boolean(m), capture, elapsedMs: Date.now() - started };
  } catch (err) {
    return {
      matched: false,
      capture: null,
      error: err instanceof Error ? `REGEX_INVALID: ${err.message}` : "REGEX_INVALID",
      elapsedMs: Date.now() - started,
    };
  }
}

// ------------------------------------------------------------
// Closed transformation catalog (spec §43) — no user code.
// ------------------------------------------------------------

/** Parse a monetary string to exact decimal STRING ("250000.00")
 *  honoring the configured format. Ambiguous input returns null —
 *  the movement goes to review (§74).
 *  Format contract: COP_ES uses "." for thousands and "," for
 *  decimals; COP_EN the reverse. When the declared decimal marker is
 *  absent, every occurrence of it is treated as thousands
 *  ("1.250.000" → 1250000). */
export function parseAmount(raw: string, format: "COP_ES" | "COP_EN" | "PLAIN"): string | null {
  const text = raw.replace(/[^\d.,]/g, "");
  if (!text) return null;
  if (format === "PLAIN") {
    if (!/^\d+$/.test(text)) return null;
    const n = Number(text);
    return Number.isFinite(n) && n >= 0 ? n.toFixed(2) : null;
  }

  const decSep = format === "COP_ES" ? "," : ".";
  const thSep = format === "COP_ES" ? "." : ",";
  let intPart = text;
  let decPart = "";
  const decIdx = text.lastIndexOf(decSep);
  if (decIdx !== -1) {
    decPart = text.slice(decIdx + 1);
    intPart = text.slice(0, decIdx);
    // A decimal marker followed by more than 2 digits (or junk) is
    // actually a malformed thousands group → ambiguous → review.
    if (decPart.length > 2 || !/^\d*$/.test(decPart)) return null;
  } else {
    // No declared decimal marker → every marker seen is thousands.
    decPart = "";
  }
  if (!/^\d*$/.test(intPart.split(thSep).join(""))) {
    // Mixed separators in impossible places → ambiguous → review.
    return null;
  }
  if (intPart === "") intPart = "0";
  // Thousands grouping must be well-formed (validated BEFORE
  // stripping): first group 1–3 digits, every later group EXACTLY 3.
  // "250.0000" is not valid es-CO formatting → ambiguous → review (§74).
  const groups = intPart.split(thSep);
  for (let i = 1; i < groups.length; i++) {
    if (!/^\d{3}$/.test(groups[i])) return null;
  }
  intPart = groups.join("");
  if (intPart === "") intPart = "0";
  const n = Number(`${intPart}.${decPart || "0"}`);
  if (!Number.isFinite(n) || n < 0) return null;
  return n.toFixed(2);
}

/** Parse dd/mm/yyyy | dd-mm-yyyy | yyyy-mm-dd → ISO yyyy-mm-dd. */
export function parseDate(raw: string): string | null {
  const text = raw.trim();
  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(m[1], m[2], m[3]);
  m = text.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/);
  if (m) {
    // Bancolombia writes BOTH "11/12/26" and "10/12/2026" — a 2-digit
    // year is always this century (2000+).
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    return iso(String(year), m[2], m[1]); // day-first (Colombia)
  }
  return null;
}

function iso(y: string, mo: string, d: string): string | null {
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Parse hh:mm[:ss] (AM/PM optional) → "HH:MM:SS". */
export function parseTime(raw: string): string | null {
  const text = raw.trim().toUpperCase();
  const m = text.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/);
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = Number(m[2]);
  const seconds = Number(m[3] ?? "0");
  const meridiem = m[4];
  if (meridiem === "PM" && hours < 12) hours += 12;
  if (meridiem === "AM" && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function applyTransformation(
  transformation: ExtractionTransformation,
  value: string,
  rule: Pick<TransactionExtractionRule, "data_type" | "expected_format">,
): string {
  switch (transformation) {
    case "TRIM":
      return value.trim();
    case "NORMALIZE_SPACES":
      return value.replace(/\s+/g, " ").trim();
    case "UPPER":
      return value.toUpperCase();
    case "LOWER":
      return value.toLowerCase();
    case "DIGITS_ONLY":
      return value.replace(/\D/g, "");
    case "LAST_DIGITS":
      return value.replace(/\D/g, "").slice(-4);
    case "STRIP_INVALID":
      return value.replace(/[^\w\sáéíóúñüÁÉÍÓÚÑÜ.,:;@#\-/]/g, "").trim();
    case "NORMALIZE_REFERENCE":
      return value.replace(/\s+/g, "").toUpperCase();
    case "CURRENCY_CO":
    case "CURRENCY_INT": {
      const parsed = parseAmount(
        value,
        transformation === "CURRENCY_CO" ? "COP_ES" : "COP_EN",
      );
      return parsed ?? value;
    }
    case "DATE_CONVERT":
      return parseDate(value) ?? value;
    case "TIME_CONVERT":
      return parseTime(value) ?? value;
    case "NONE":
    default: {
      // AMOUNT/DATE/TIME rules normalize via their declared data type
      // even without an explicit transformation.
      if (rule.data_type === "AMOUNT") return parseAmount(value, rule.expected_format) ?? value;
      if (rule.data_type === "DATE") return parseDate(value) ?? value;
      if (rule.data_type === "TIME") return parseTime(value) ?? value;
      return value;
    }
  }
}
