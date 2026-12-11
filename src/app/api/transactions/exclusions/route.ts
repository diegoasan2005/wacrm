// /api/transactions/exclusions — exclusiones con prioridad absoluta
// (spec §41). POST supports bulk paste: one address/domain per line.
import { NextResponse } from "next/server";
import type { AccountContext } from "@/lib/auth/account";
import { pickFields, requireTx, fieldErrorResponse, collectionHandlers, } from "@/lib/transactions/api";
import { looksCatastrophic } from "@/lib/transactions/engine/primitives";
import "@/lib/transactions/schemas";

function validateRegex(value: string | undefined, operator: string | undefined): NextResponse | null {
  if (!value || operator !== "REGEX") return null;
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
  table: "transaction_exclusions",
  action: "config" as const,
  wrapKey: "exclusions",
  rowKey: "exclusion",
  orderBy: { column: "priority" as const, ascending: true },
  beforeInsert: async (_ctx: AccountContext, row: Record<string, unknown>) => {
    const r = row as { operator: string; value: string; field: string; exclusion_type: string };
    // A CONTENT-type exclusion must target BODY/NORMALIZED_TEXT.
    if (
      (r.exclusion_type === "CONTENT_REGEX" || r.exclusion_type === "KEYWORD") &&
      r.field !== "BODY" &&
      r.field !== "NORMALIZED_TEXT" &&
      r.field !== "SUBJECT"
    ) {
      return NextResponse.json({ error: "Las exclusiones de contenido evalúan asunto o cuerpo" }, { status: 400 });
    }
    return validateRegex(r.value, r.operator);
  },
  beforeUpdate: async (_ctx: AccountContext, row: Record<string, unknown>) => {
    const r = row as { operator?: string; value?: string };
    return validateRegex(r.value, r.operator);
  },
};

export const GET = collectionHandlers(cfg).GET;

/** Bulk ingest — { bulk: "a@x.com\nempresa.example\n…" } creates an
 *  EMAIL exclusion per line containing "@", a DOMAIN exclusion
 *  otherwise (spec §41: ingreso masivo, uno por línea). */
export async function POST(request: Request) {
  try {
    const ctx = await requireTx("config");
    const body = (await request.json().catch(() => null)) as
      | { bulk?: string; single?: Record<string, unknown> }
      | null;
    if (!body) return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });

    if (typeof body.bulk === "string") {
      const lines = body.bulk
        .split(/\r?\n/)
        .map((l) => l.trim().toLowerCase())
        .filter((l) => l.length > 0 && l.length <= 200);
      if (lines.length === 0) {
        return NextResponse.json({ error: "No hay líneas válidas para importar" }, { status: 400 });
      }
      const rows = lines.map((line, i) => ({
        account_id: ctx.accountId,
        name: line.slice(0, 160),
        exclusion_type: line.includes("@") ? "EMAIL" : "DOMAIN",
        field: line.includes("@") ? "SENDER" : "SENDER_DOMAIN",
        operator: "EQUALS",
        value: line,
        scope: "GENERAL",
        priority: i,
        is_active: true,
        created_by: ctx.userId,
        updated_by: ctx.userId,
      }));
      const { data, error } = await ctx.supabase
        .from("transaction_exclusions")
        .insert(rows)
        .select("id");
      if (error) {
        console.error("[POST exclusions bulk]", error);
        return NextResponse.json({ error: "No se pudieron crear las exclusiones" }, { status: 500 });
      }
      return NextResponse.json({ created: data?.length ?? 0 }, { status: 201 });
    }

    if (body.single) {
      const { SCHEMA_REGISTRY } = await import("@/lib/transactions/api");
      const schema = SCHEMA_REGISTRY.get("transaction_exclusions")!;
      const parsed = pickFields(body.single, schema);
      const reject = cfg.beforeInsert ? await cfg.beforeInsert(ctx, parsed) : null;
      if (reject) return reject;
      const { data, error } = await ctx.supabase
        .from("transaction_exclusions")
        .insert({ ...parsed, account_id: ctx.accountId, created_by: ctx.userId, updated_by: ctx.userId })
        .select("*")
        .single();
      if (error) {
        console.error("[POST exclusions single]", error);
        return NextResponse.json({ error: "No se pudo guardar la exclusión" }, { status: 500 });
      }
      return NextResponse.json({ exclusion: data }, { status: 201 });
    }

    return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });
  } catch (err) {
    return fieldErrorResponse(err);
  }
}
