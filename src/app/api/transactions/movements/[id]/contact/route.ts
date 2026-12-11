// /api/transactions/movements/[id]/contact — asociar / quitar
// contacto y negocio (spec §80). No association is auto-created by
// the engine; this is always an explicit, audited decision.
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { writeAudit } from "@/lib/transactions/audit";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await requireTx("operate");
    const body = (await request.json().catch(() => ({}))) as {
      contact_id?: unknown;
      deal_id?: unknown;
    };

    const update: Record<string, unknown> = {};
    if (body.contact_id === null) update.contact_id = null;
    else if (typeof body.contact_id === "string" && body.contact_id) {
      // The contact must exist in THIS account (RLS would also block).
      const { data: contact } = await ctx.supabase
        .from("contacts")
        .select("id")
        .eq("id", body.contact_id)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (!contact) return NextResponse.json({ error: "Contacto no encontrado" }, { status: 404 });
      update.contact_id = body.contact_id;
    }
    if (body.deal_id === null) update.deal_id = null;
    else if (typeof body.deal_id === "string" && body.deal_id) {
      const { data: deal } = await ctx.supabase
        .from("deals")
        .select("id")
        .eq("id", body.deal_id)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (!deal) return NextResponse.json({ error: "Negocio no encontrado" }, { status: 404 });
      update.deal_id = body.deal_id;
    }
    if (Object.keys(update).length === 0) {
      return NextResponse.json({ error: "Nada que actualizar" }, { status: 400 });
    }

    const { error } = await ctx.supabase
      .from("transaction_movements")
      .update(update)
      .eq("id", id)
      .eq("account_id", ctx.accountId);
    if (error) {
      console.error("[POST movements/contact]", error);
      return NextResponse.json({ error: "No se pudo asociar" }, { status: 500 });
    }

    await writeAudit(ctx, "association_updated", "transaction_movements", id, JSON.stringify(update));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
