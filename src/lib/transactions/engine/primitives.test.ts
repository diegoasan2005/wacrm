import { describe, expect, it } from "vitest";

import {
  ENGINE_LIMITS,
  applyTransformation,
  domainOf,
  htmlToText,
  isForwarded,
  looksCatastrophic,
  matchOperator,
  normalizeText,
  parseAmount,
  parseDate,
  parseTime,
  safeRegex,
  stripAccents,
} from "./primitives";

describe("parseAmount — exact decimal conversion (§74)", () => {
  it("parses Colombian format with dot thousands + comma decimals", () => {
    expect(parseAmount("$1.250.000,00", "COP_ES")).toBe("1250000.00");
    expect(parseAmount("1.250.000", "COP_ES")).toBe("1250000.00");
  });

  it("parses EN format with comma thousands + dot decimals", () => {
    expect(parseAmount("$500,000.00", "COP_EN")).toBe("500000.00");
    expect(parseAmount("500,000", "COP_EN")).toBe("500000.00");
  });

  it("parses plain digits", () => {
    expect(parseAmount("COP 500000", "PLAIN")).toBe("500000.00");
  });

  it("returns null on ambiguous or garbage input — review path", () => {
    // Single dot with >2 trailing digits: ambiguous separator.
    expect(parseAmount("250.0000", "COP_ES")).toBeNull();
    expect(parseAmount("abc", "COP_ES")).toBeNull();
    expect(parseAmount("", "COP_ES")).toBeNull();
  });
});

describe("parseDate / parseTime", () => {
  it("parses day-first Colombian dates", () => {
    expect(parseDate("25/12/2026")).toBe("2026-12-25");
    expect(parseDate("03-01-2026")).toBe("2026-01-03");
    expect(parseDate("2026-12-25")).toBe("2026-12-25");
  });

  it("rejects impossible dates", () => {
    expect(parseDate("32/12/2026")).toBeNull();
    expect(parseDate("15/13/2026")).toBeNull();
    expect(parseDate("hoy")).toBeNull();
  });

  it("parses 12h and 24h times", () => {
    expect(parseTime("14:30")).toBe("14:30:00");
    expect(parseTime("02:05 PM")).toBe("14:05:00");
    expect(parseTime("12:00 AM")).toBe("00:00:00");
    expect(parseTime("25:99")).toBeNull();
  });
});

describe("htmlToText — safe conversion, no remote content", () => {
  it("strips tags and scripts, decodes entities", () => {
    const html = "<html><head><style>.x{}</style></head><body><p>Hola &amp; adiós</p><script>evil()</script><br>fin</body></html>";
    const text = htmlToText(html);
    expect(text).not.toContain("evil");
    expect(text).not.toContain("<");
    expect(text).toContain("Hola & adiós");
    expect(text).toContain("fin");
  });
});

describe("normalize helpers", () => {
  it("strips accents and lowercases", () => {
    expect(normalizeText("TRANSFERENCia RÉcibida")).toBe("transferencia recibida");
    expect(stripAccents("días ñandú")).toBe("dias nandu");
    expect(domainOf("Notificaciones@Bancolombia.Com.Co")).toBe("bancolombia.com.co");
  });

  it("detects forwarded subjects", () => {
    expect(isForwarded("Fw: transferencia")).toBe(true);
    expect(isForwarded("Transferencia recibida")).toBe(false);
  });
});

describe("matchOperator", () => {
  const budget = { remainingMs: 100 };

  it("contains/not_contains with accent+case insensitivity", () => {
    expect(matchOperator("CONTAINS", "Transferencia RECIBIDA", "recibida", { caseSensitive: false, ignoreAccents: true, regexBudget: budget }).matches).toBe(true);
    expect(matchOperator("NOT_CONTAINS", "abc", "x", { caseSensitive: false, ignoreAccents: true, regexBudget: budget }).matches).toBe(true);
    expect(matchOperator("CONTAINS", "abc", "x", { caseSensitive: false, ignoreAccents: true, regexBudget: budget }).matches).toBe(false);
  });

  it("domain match is whole-domain, never a fragment", () => {
    expect(matchOperator("DOMAIN_MATCH", "bancolombia.com.co", "ombia.com.co", { caseSensitive: false, ignoreAccents: true, regexBudget: budget }).matches).toBe(false);
    expect(matchOperator("DOMAIN_MATCH", "mail.bancolombia.com.co", "bancolombia.com.co", { caseSensitive: false, ignoreAccents: true, regexBudget: budget }).matches).toBe(true);
  });

  it("regex operators report errors instead of throwing", () => {
    const r = matchOperator("REGEX", "abc", "([unclosed", { caseSensitive: false, ignoreAccents: true, regexBudget: budget });
    expect(r.matches).toBe(false);
    expect(r.regexError).toBeTruthy();
  });
});

describe("safeRegex — ReDoS guards (§44)", () => {
  it("rejects invalid patterns without throwing", () => {
    expect(safeRegex("([bad", "x", { remainingMs: 100 }).error).toBeTruthy();
  });

  it("rejects catastrophic patterns by heuristic", () => {
    expect(looksCatastrophic("(a+)+$")).toBe(true);
    expect(safeRegex("(a+)+$", "aaaaaaaaaaaaaaaaaaaaaaaaaaaa!", { remainingMs: 100 }).error).toBe("REGEX_CATASTROPHIC");
  });

  it("respects the budget", () => {
    expect(safeRegex("a", "aaa", { remainingMs: 0 }).budgetExceeded).toBe(true);
  });

  it("captures the requested group", () => {
    const run = safeRegex("valor\\s*recibido\\s*:?\\s*\\$?\\s*([\\d.,]+)", "Su valor recibido: $1.250.000,00 gracias", { remainingMs: 100 }, { captureGroup: 1 });
    expect(run.matched).toBe(true);
    expect(run.capture).toBe("1.250.000,00");
  });

  it("caps the evaluated input length", () => {
    const big = "x".repeat(ENGINE_LIMITS.maxEvalTextLength + 5000);
    expect(safeRegex("y", big, { remainingMs: 100 }).matched).toBe(false);
  });
});

describe("applyTransformation — closed catalog (§43)", () => {
  it("converts currencies", () => {
    expect(applyTransformation("CURRENCY_CO", "$1.250.000,00", { data_type: "AMOUNT", expected_format: "COP_ES" })).toBe("1250000.00");
    expect(applyTransformation("CURRENCY_INT", "500,000.00", { data_type: "AMOUNT", expected_format: "COP_EN" })).toBe("500000.00");
  });

  it("converts dates and times", () => {
    expect(applyTransformation("DATE_CONVERT", "25/12/2026", { data_type: "DATE", expected_format: "COP_ES" })).toBe("2026-12-25");
    expect(applyTransformation("TIME_CONVERT", "2:05 pm", { data_type: "TIME", expected_format: "COP_ES" })).toBe("14:05:00");
  });

  it("extracts digits / last digits", () => {
    expect(applyTransformation("LAST_DIGITS", "cuenta *1234", { data_type: "TEXT", expected_format: "PLAIN" })).toBe("1234");
    expect(applyTransformation("DIGITS_ONLY", "Ref ABC-123", { data_type: "TEXT", expected_format: "PLAIN" })).toBe("123");
  });

  it("normalizes references", () => {
    expect(applyTransformation("NORMALIZE_REFERENCE", " abc 123 ", { data_type: "TEXT", expected_format: "PLAIN" })).toBe("ABC123");
  });
});
