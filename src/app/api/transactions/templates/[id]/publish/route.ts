// /api/transactions/templates/[id]/publish — APLICAR (spec §56).
// Snapshots the template + its rules into transaction_config_versions,
// bumps the version, and marks the template ACTIVE. Only ACTIVE
// templates participate in processing; unvalidated ones stay DRAFT.
import { NextResponse } from "next/server";
import { requireTx } from "@/lib/transactions/api";
import { invalidateTransactionsConfigCache } from "@/lib/transactions/config";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await requireTx("config");
    const body = (await request.json().catch(() => ({}))) as { change_summary?: string };

    const { data: template } = await ctx.supabase
      .from("transaction_templates")
      .select("*")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (!template) return NextResponse.json({ error: "Plantilla no encontrada" }, { status: 404 });

    // Snapshot EVERYTHING the engine uses for this template.
    const [rulesRes, groupsRes, extRes] = await Promise.all([
      ctx.supabase.from("transaction_filter_rules").select("*").eq("account_id", ctx.accountId),
      ctx.supabase.from("transaction_filter_groups").select("*").eq("account_id", ctx.accountId),
      ctx.supabase.from("transaction_extraction_rules").select("*").eq("account_id", ctx.accountId),
    ]);
    const snapshot = {
      template,
      filter_rules: (rulesRes.data ?? []).filter(
        (r) => r.template_id === id || (!r.template_id && !r.group_id),
      ),
      filter_groups: (groupsRes.data ?? []).filter((g) => g.template_id === id),
      extraction_rules: (extRes.data ?? []).filter(
        (r) => r.template_id === id || (!r.template_id && !r.bank_id),
      ),
    };

    const newVersion = (template.version ?? 1) + 1;
    const { error } = await ctx.supabase
      .from("transaction_templates")
      .update({
        status: "ACTIVE",
        version: newVersion,
        published_at: new Date().toISOString(),
        published_by: ctx.userId,
        updated_by: ctx.userId,
      })
      .eq("id", id)
      .eq("account_id", ctx.accountId);
    if (error) throw error;

    await ctx.supabase.from("transaction_config_versions").insert({
      account_id: ctx.accountId,
      entity_type: "TEMPLATE",
      entity_id: id,
      version: newVersion,
      snapshot,
      change_summary: body.change_summary ?? null,
      published_by: ctx.userId,
    });

    invalidateTransactionsConfigCache(ctx.accountId);
    return NextResponse.json({ ok: true, version: newVersion });
  } catch (err) {
    // Owner-only endpoint, no secrets — surface the exact DB error so
    // a failed publish is actionable instead of a generic 500.
    // NOTE: supabase-js throws PLAIN OBJECTS (not Error instances).
    console.error("[POST templates/publish]", err);
    const detail =
      err instanceof Error && err.message
        ? err.message
        : typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : null;
    return NextResponse.json(
      {
        error: detail
          ? `No se pudo publicar la plantilla: ${detail}`
          : "No se pudo publicar la plantilla (revisa los logs del servidor)",
      },
      { status: 500 },
    );
  }
}
