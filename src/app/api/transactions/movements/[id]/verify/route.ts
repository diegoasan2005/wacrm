// /api/transactions/movements/[id]/verify — verificar / rechazar /
// devolver a pendiente (spec §81). Admin+; records who/when/notes
// and an audit entry. An email notification is never proof — the
// caller supplies the verification evidence.
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { writeAudit } from "@/lib/transactions/audit";
import { supabaseAdmin } from "@/lib/transactions/admin-client";
import { notifyAdmins } from "@/lib/transactions/sync";

const ALLOWED = new Set(["DETECTED", "PENDING_VERIFICATION", "VERIFIED", "REJECTED"]);

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await requireTx("operate");
    const body = (await request.json().catch(() => ({}))) as {
      status?: string;
      notes?: string;
      evidence?: string;
    };
    const status = body.status ?? "";
    if (!ALLOWED.has(status)) {
      return NextResponse.json({ error: "Estado de verificación inválido" }, { status: 400 });
    }
    const notes = typeof body.notes === "string" ? body.notes.slice(0, 1000) : null;
    const evidence = typeof body.evidence === "string" ? body.evidence.slice(0, 300) : null;

    const { data: movement } = await ctx.supabase
      .from("transaction_movements")
      .select("id, verification_status, reconciled_amount, amount, payer_name, contact_id")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (!movement) return NextResponse.json({ error: "Movimiento no encontrado" }, { status: 404 });

    // Verificar exige cliente asignado; rechazar NO lo requiere — la
    // idea de rechazar es precisamente esa transacción (owner request
    // 2026-12-16). El cliente también lo exige la UI; esto blinda la API.
    if (status === "VERIFIED" && !movement.contact_id) {
      return NextResponse.json(
        { error: "Asigna un cliente al movimiento antes de verificarlo" },
        { status: 400 },
      );
    }

    // A verified movement with reconciliations cannot be rejected —
    // cancel the reconciliations first (spec §82).
    if (movement.verification_status === "VERIFIED" && status === "REJECTED" && movement.reconciled_amount > 0) {
      return NextResponse.json(
        { error: "Anula las conciliaciones activas antes de rechazar el movimiento" },
        { status: 409 },
      );
    }

    const { error } = await ctx.supabase
      .from("transaction_movements")
      .update({
        verification_status: status,
        verified_by: ctx.userId,
        verified_at: new Date().toISOString(),
        verification_notes: notes,
        verification_evidence: evidence,
      })
      .eq("id", id)
      .eq("account_id", ctx.accountId);
    if (error) {
      console.error("[POST movements/verify]", error);
      return NextResponse.json({ error: "No se pudo actualizar la verificación" }, { status: 500 });
    }

    await writeAudit(ctx, `verification_${status.toLowerCase()}`, "transaction_movements", id, notes ?? undefined);

    if (status === "VERIFIED") {
      await notifyAdmins(
        supabaseAdmin(),
        ctx.accountId,
        "bank_movement_verified",
        "Movimiento verificado",
        `El movimiento de ${movement.payer_name ?? "origen desconocido"} por ${movement.amount} fue verificado.`,
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
