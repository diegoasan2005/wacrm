// /api/transactions/filter-rules — reglas de identificación
// (spec §40). Regex operators are syntax-validated on write.
import { NextResponse } from "next/server";
import type { AccountContext } from "@/lib/auth/account";
import { collectionHandlers, } from "@/lib/transactions/api";
import { looksCatastrophic } from "@/lib/transactions/engine/primitives";
import "@/lib/transactions/schemas";

function validateRegexValue(value: string | undefined, operator: string | undefined): NextResponse | null {
  if (!value || (operator !== "REGEX" && operator !== "NOT_REGEX")) return null;
  try {
    new RegExp(value, "i");
  } catch {
    return NextResponse.json({ error: "El valor no es una expresión regular válida" }, { status: 400 });
  }
  if (looksCatastrophic(value)) {
    return NextResponse.json({ error: "La expresión es potencialmente catastráfica (ReDoS)" }, { status: 400 });
  }
  return null;
}

const cfg = {
  table: "transaction_filter_rules",
  action: "config" as const,
  wrapKey: "filterRules",
  rowKey: "filterRule",
  orderBy: { column: "priority" as const, ascending: true },
  beforeInsert: async (_ctx: AccountContext, row: Record<string, unknown>) => {
    const r = row as { operator: string; value: string };
    return validateRegexValue(r.value, r.operator);
  },
  beforeUpdate: async (_ctx: AccountContext, row: Record<string, unknown>) => {
    const r = row as { operator?: string; value?: string };
    return validateRegexValue(r.value, r.operator);
  },
};

export const GET = collectionHandlers(cfg).GET;
export const POST = collectionHandlers(cfg).POST;
