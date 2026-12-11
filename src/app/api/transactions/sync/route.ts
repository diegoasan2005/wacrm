// /api/transactions/sync — manual sync of ALL authorized
// connections (or one specific). Same engine + locks as the cron
// (spec §52); admin+.
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { runConnectionSync } from "@/lib/transactions/sync";
import { writeAudit } from "@/lib/transactions/audit";

export async function POST(request: Request) {
  try {
    const ctx = await requireTx("operate");
    const body = (await request.json().catch(() => ({}))) as { connection_id?: string };

    let query = ctx.supabase
      .from("transaction_email_connections")
      .select("id, email")
      .eq("account_id", ctx.accountId)
      .eq("auth_status", "AUTHORIZED")
      .not("folder_id", "is", null);
    if (body.connection_id) query = query.eq("id", body.connection_id);
    const { data: connections, error } = await query;
    if (error) {
      console.error("[POST sync]", error);
      return NextResponse.json({ error: "No se pudieron listar las cuentas" }, { status: 500 });
    }
    if (!connections || connections.length === 0) {
      return NextResponse.json({ error: "No hay cuentas de correo autorizadas para sincronizar" }, { status: 409 });
    }

    const results: Array<{ email: string; ok: boolean; error?: string }> = [];
    let movementsHint = 0;
    for (const conn of connections) {
      const res = await runConnectionSync(ctx.accountId, conn.id, "MANUAL", ctx.userId);
      results.push({ email: conn.email, ok: res.ok, error: res.error });
      if (res.ok) movementsHint++;
    }
    await writeAudit(ctx, "manual_sync", "transaction_email_connections", null, `${results.filter((r) => r.ok).length}/${results.length} ok`);
    return NextResponse.json({ ok: true, results, synced: movementsHint });
  } catch (err) {
    return toErrorResponse(err);
  }
}
