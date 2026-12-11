// /api/transactions/regex-rules — expresiones regulares de
// extracción (spec §42). Patterns are validated (syntax + ReDoS
// heuristics) on every write; new rules start INACTIVE until they
// are proven against real samples in the simulator (spec §91).
import { NextResponse } from "next/server";
import type { AccountContext } from "@/lib/auth/account";
import { collectionHandlers, } from "@/lib/transactions/api";
import { looksCatastrophic } from "@/lib/transactions/engine/primitives";
import "@/lib/transactions/schemas";

function validatePattern(pattern: string | undefined): NextResponse | null {
  if (!pattern) return null;
  try {
    new RegExp(pattern, "i");
  } catch {
    return NextResponse.json({ error: "El patrón no es una expresión regular válida" }, { status: 400 });
  }
  if (looksCatastrophic(pattern)) {
    return NextResponse.json({ error: "El patrón es potencialmente catastráfico (ReDoS) — simplifícalo" }, { status: 400 });
  }
  return null;
}

const cfg = {
  table: "transaction_extraction_rules",
  action: "config" as const,
  wrapKey: "regexRules",
  rowKey: "regexRule",
  orderBy: { column: "priority" as const, ascending: true },
  beforeInsert: async (_ctx: AccountContext, row: Record<string, unknown>) => validatePattern(row.pattern as string | undefined),
  beforeUpdate: async (_ctx: AccountContext, row: Record<string, unknown>) => validatePattern(row.pattern as string | undefined),
};

export const GET = collectionHandlers(cfg).GET;
export const POST = collectionHandlers(cfg).POST;
