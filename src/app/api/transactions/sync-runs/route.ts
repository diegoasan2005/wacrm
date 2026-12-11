// /api/transactions/sync-runs — historial de sincronizaciones
// (spec §54) + detalle de errores por ejecución.
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";

export async function GET(request: Request) {
  try {
    const ctx = await requireTx("view");
    const p = new URL(request.url).searchParams;
    let query = ctx.supabase
      .from("transaction_sync_runs")
      .select("*, connection:transaction_email_connections(id, email)")
      .eq("account_id", ctx.accountId)
      .order("started_at", { ascending: false })
      .limit(100);
    const connectionId = p.get("connection_id");
    if (connectionId) query = query.eq("connection_id", connectionId);
    const { data, error } = await query;
    if (error) {
      console.error("[GET sync-runs]", error);
      return NextResponse.json({ error: "No se pudo cargar el historial" }, { status: 500 });
    }
    return NextResponse.json({ runs: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
