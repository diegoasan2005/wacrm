// /api/transactions/audit — auditoría del módulo (spec §88).
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";

export async function GET(request: Request) {
  try {
    const ctx = await requireTx("audit");
    const p = new URL(request.url).searchParams;
    let query = ctx.supabase
      .from("transaction_audit_log")
      .select("id, user_id, action, entity, entity_id, correlation_id, old_values, new_values, notes, created_at")
      .eq("account_id", ctx.accountId)
      .order("created_at", { ascending: false })
      .limit(200);
    const entity = p.get("entity");
    if (entity) query = query.eq("entity", entity);
    const entityId = p.get("entity_id");
    if (entityId) query = query.eq("entity_id", entityId);
    const { data, error } = await query;
    if (error) {
      console.error("[GET audit]", error);
      return NextResponse.json({ error: "No se pudo cargar la auditoría" }, { status: 500 });
    }
    return NextResponse.json({ audit: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
