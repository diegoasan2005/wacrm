// /api/transactions/senders — remitentes autorizados (spec §39).
// Pattern-type senders are regex-validated before persisting.
import { NextResponse } from "next/server";
import type { AccountContext } from "@/lib/auth/account";
import { collectionHandlers, } from "@/lib/transactions/api";
import { looksCatastrophic } from "@/lib/transactions/engine/primitives";
import "@/lib/transactions/schemas";

function validatePattern(pattern: string | null): NextResponse | null {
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
  table: "transaction_senders",
  action: "config" as const,
  wrapKey: "senders",
  rowKey: "sender",
  orderBy: { column: "priority" as const, ascending: true },
  beforeInsert: async (_ctx: AccountContext, row: Record<string, unknown>) => {
    const r = row as { match_type: string; email_address?: string | null; domain?: string | null; pattern?: string | null };
    if (r.match_type === "EXACT_EMAIL" && !r.email_address) {
      return NextResponse.json({ error: "Coincidencia por dirección requiere el correo exacto" }, { status: 400 });
    }
    if ((r.match_type === "DOMAIN" || r.match_type === "SUBDOMAIN") && !r.domain) {
      return NextResponse.json({ error: "Coincidencia por dominio requiere el dominio" }, { status: 400 });
    }
    if (r.match_type === "PATTERN" && !r.pattern) {
      return NextResponse.json({ error: "Coincidencia por patrón requiere la expresión regular" }, { status: 400 });
    }
    return validatePattern(r.pattern ?? null);
  },
  beforeUpdate: async (_ctx: AccountContext, row: Record<string, unknown>) =>
    validatePattern((row.pattern as string | null) ?? null),
};

export const GET = collectionHandlers(cfg).GET;
export const POST = collectionHandlers(cfg).POST;
