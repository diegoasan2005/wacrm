// /api/transactions/movements/[id]/reconcile — conciliación total o
// parcial vía RPC (validación transaccional del tope, spec §82).
// Solo movimientos VERIFIED concilian.
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { writeAudit } from "@/lib/transactions/audit";
import { supabaseAdmin } from "@/lib/transactions/admin-client";
import { notifyAdmins } from "@/lib/transactions/sync";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await requireTx("operate");
    const body = (await request.json().catch(() => ({}))) as {
      amount?: unknown;
      contact_id?: unknown;
      deal_id?: unknown;
      notes?: unknown;
    };
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "El monto a conciliar debe ser positivo" }, { status: 400 });
    }

    const { data, error } = await ctx.supabase.rpc("reconcile_transaction_movement", {
      p_movement_id: id,
      p_amount: amount,
      p_contact_id: typeof body.contact_id === "string" && body.contact_id ? body.contact_id : null,
      p_deal_id: typeof body.deal_id === "string" && body.deal_id ? body.deal_id : null,
      p_notes: typeof body.notes === "string" && body.notes ? body.notes.slice(0, 1000) : null,
    });
    if (error) {
      // 22023 = validation raise (exceeds available / not verified),
      // 42501 = permission — localize known messages.
      const msg = error.message ?? "";
      if (error.code === "22023" || error.code === "42501") {
        const friendly = msg.includes("verified")
          ? "Solo los movimientos verificados pueden conciliarse"
          : msg.includes("exceeds")
            ? "La conciliación supera el valor disponible del movimiento"
            : msg.includes("cancelled")
              ? "La conciliación del movimiento fue anulada"
              : msg.includes("administrators")
                ? "Solo los administradores pueden conciliar"
                : msg;
        return NextResponse.json({ error: friendly }, { status: 409 });
      }
      console.error("[POST movements/reconcile]", error);
      return NextResponse.json({ error: "No se pudo conciliar el movimiento" }, { status: 500 });
    }

    await writeAudit(ctx, "reconciled", "transaction_movements", id, `Monto: ${amount}`);

    await notifyAdmins(
      supabaseAdmin(),
      ctx.accountId,
      "bank_movement_reconciled",
      "Movimiento conciliado",
      `Se conciliaron ${amount} del movimiento ${id.slice(0, 8)}…`,
    );

    return NextResponse.json({ movement: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
