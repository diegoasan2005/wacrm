// /api/transactions/versions — published configuration snapshots
// (PREVIEW / APLICAR / restore — spec §56).
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";

export async function GET(request: Request) {
  try {
    const ctx = await requireTx("config");
    const url = new URL(request.url);
    const entityType = url.searchParams.get("entity_type");
    const entityId = url.searchParams.get("entity_id");

    let query = ctx.supabase
      .from("transaction_config_versions")
      .select("id, entity_type, entity_id, version, change_summary, validation_result, published_by, published_at, snapshot")
      .eq("account_id", ctx.accountId)
      .order("published_at", { ascending: false })
      .limit(100);
    if (entityType) query = query.eq("entity_type", entityType);
    if (entityId) query = query.eq("entity_id", entityId);

    const { data, error } = await query;
    if (error) {
      console.error("[GET versions]", error);
      return NextResponse.json({ error: "No se pudieron cargar las versiones" }, { status: 500 });
    }
    return NextResponse.json({ versions: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
