// /api/transactions/templates — plantillas de procesamiento
// (spec §45). POST supports {duplicate_of} to clone.
import { NextResponse } from "next/server";
import { requireTx, fieldErrorResponse, pickFields, collectionHandlers, } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";

const cfg = {
  table: "transaction_templates",
  action: "config" as const,
  wrapKey: "templates",
  rowKey: "template",
  orderBy: { column: "priority" as const, ascending: true },
  immutable: ["version", "published_at", "published_by"],
};

export const GET = collectionHandlers(cfg).GET;

export async function POST(request: Request) {
  try {
    const ctx = await requireTx("config");
    const body = (await request.json().catch(() => null)) as
      | { duplicate_of?: string } & Record<string, unknown>
      | null;
    if (!body) return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });

    if (typeof body.duplicate_of === "string" && body.duplicate_of) {
      const { data: source } = await ctx.supabase
        .from("transaction_templates")
        .select("*")
        .eq("id", body.duplicate_of)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (!source) return NextResponse.json({ error: "Plantilla origen no encontrada" }, { status: 404 });
      const { id: _id, version: _v, published_at: _pa, published_by: _pb, created_at: _c, updated_at: _u, ...rest } = source;
      const { data, error } = await ctx.supabase
        .from("transaction_templates")
        .insert({
          ...rest,
          name: `${source.name} (copia)`.slice(0, 160),
          status: "DRAFT",
          version: 1,
          created_by: ctx.userId,
          updated_by: ctx.userId,
        })
        .select("*")
        .single();
      if (error) {
        console.error("[POST templates duplicate]", error);
        return NextResponse.json({ error: "No se pudo duplicar la plantilla" }, { status: 500 });
      }
      return NextResponse.json({ template: data }, { status: 201 });
    }

    const { SCHEMA_REGISTRY } = await import("@/lib/transactions/api");
    const parsed = pickFields(body, SCHEMA_REGISTRY.get("transaction_templates")!);
    const { data, error } = await ctx.supabase
      .from("transaction_templates")
      .insert({ ...parsed, account_id: ctx.accountId, created_by: ctx.userId, updated_by: ctx.userId })
      .select("*")
      .single();
    if (error) {
      console.error("[POST templates]", error);
      if (error.code === "23505") {
        return NextResponse.json({ error: "Ya existe una plantilla con ese nombre" }, { status: 409 });
      }
      return NextResponse.json({ error: "No se pudo crear la plantilla" }, { status: 500 });
    }
    return NextResponse.json({ template: data }, { status: 201 });
  } catch (err) {
    return fieldErrorResponse(err);
  }
}
