// /api/transactions/reconciliations — list + cancel (anulación,
// spec §82). Cancel goes through the RPC so the movement's
// reconciled amount/status are recomputed transactionally.
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { writeAudit } from "@/lib/transactions/audit";

export async function GET(request: Request) {
  try {
    const ctx = await requireTx("view");
    const p = new URL(request.url).searchParams;
    let query = ctx.supabase
      .from("transaction_reconciliations")
      .select("*, contact:contacts(id, name, last_name)")
      .eq("account_id", ctx.accountId)
      .order("created_at", { ascending: false })
      .limit(200);
    const movementId = p.get("movement_id");
    if (movementId) query = query.eq("movement_id", movementId);
    const { data, error } = await query;
    if (error) {
      console.error("[GET reconciliations]", error);
      return NextResponse.json({ error: "No se pudieron cargar las conciliaciones" }, { status: 500 });
    }
    return NextResponse.json({ reconciliations: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await requireTx("operate");
    const id = new URL(request.url).searchParams.get("id");
    if (!id) return NextResponse.json({ error: "Falta el id" }, { status: 400 });
    const { data, error } = await ctx.supabase.rpc("cancel_transaction_reconciliation", {
      p_reconciliation_id: id,
    });
    if (error) {
      const msg = error.message ?? "";
      if (error.code === "22023" || error.code === "42501") {
        return NextResponse.json(
          {
            error: msg.includes("administrators")
              ? "Solo los administradores pueden anular conciliaciones"
              : msg.includes("already cancelled")
                ? "La conciliación ya está anulada"
                : msg,
          },
          { status: 409 },
        );
      }
      console.error("[DELETE reconciliations]", error);
      return NextResponse.json({ error: "No se pudo anular la conciliación" }, { status: 500 });
    }
    await writeAudit(ctx, "reconciliation_cancelled", "transaction_reconciliations", id);
    return NextResponse.json({ movement: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
