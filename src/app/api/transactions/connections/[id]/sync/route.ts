// /api/transactions/connections/[id]/sync — manual sync of ONE
// connection. Uses the SAME engine and locks as the cron (spec §52).
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { runConnectionSync } from "@/lib/transactions/sync";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await requireTx("operate");
    const result = await runConnectionSync(ctx.accountId, id, "MANUAL", ctx.userId);
    if (!result.ok) {
      return NextResponse.json(
        {
          error:
            result.error ??
            (result.skipped === "locked"
              ? "Otra ejecución está procesando esta cuenta"
              : result.skipped === "not_authorized"
                ? "La cuenta no está autorizada"
                : result.skipped === "no_folder"
                  ? "Selecciona la carpeta antes de sincronizar"
                  : "La sincronización no pudo ejecutarse"),
          detail: result,
        },
        { status: 409 },
      );
    }
    return NextResponse.json({ ok: true, run_id: result.runId });
  } catch (err) {
    return toErrorResponse(err);
  }
}
