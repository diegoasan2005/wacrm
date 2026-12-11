// /api/transactions/regex-rules/test — single-regex tester
// (simulador de expresión individual, spec §55). Pure evaluation:
// syntax check, ReDoS heuristic, capture group, transformation.
// Nothing is persisted.
import { NextResponse } from "next/server";
import { requireTx, fieldErrorResponse } from "@/lib/transactions/api";
import { applyTransformation, safeRegex } from "@/lib/transactions/engine/primitives";

export async function POST(request: Request) {
  try {
    const ctx = await requireTx("config");
    void ctx;
    const body = (await request.json().catch(() => null)) as
      | {
          pattern?: unknown;
          flags?: unknown;
          capture_group?: unknown;
          text?: unknown;
          case_sensitive?: unknown;
          transformation?: unknown;
          data_type?: unknown;
          expected_format?: unknown;
        }
      | null;
    if (!body || typeof body.pattern !== "string" || typeof body.text !== "string") {
      return NextResponse.json({ error: "Patrón y texto son obligatorios" }, { status: 400 });
    }

    const budget = { remainingMs: 200 };
    const run = safeRegex(body.pattern, body.text, budget, {
      captureGroup: Number(body.capture_group) || 1,
      caseSensitive: body.case_sensitive === true,
    });
    if (run.error) {
      return NextResponse.json({ ok: false, error: run.error });
    }
    const transformed =
      run.capture !== null && typeof body.transformation === "string"
        ? applyTransformation(
            body.transformation as Parameters<typeof applyTransformation>[0],
            run.capture,
            {
              data_type: (body.data_type as "TEXT" | "AMOUNT" | "DATE" | "TIME") ?? "TEXT",
              expected_format: (body.expected_format as "COP_ES" | "COP_EN" | "PLAIN") ?? "COP_ES",
            },
          )
        : run.capture;
    return NextResponse.json({
      ok: true,
      matched: run.matched,
      capture: run.capture,
      transformed,
      elapsed_ms: run.elapsedMs,
    });
  } catch (err) {
    return fieldErrorResponse(err);
  }
}
