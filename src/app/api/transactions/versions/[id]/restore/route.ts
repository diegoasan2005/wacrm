// /api/transactions/versions/[id]/restore — restore a published
// snapshot (spec §56). Writes the template fields back as DRAFT and
// replaces its rule set with the snapshot's; the restored version
// must be re-validated (PREVIEW/SIMULAR) before publishing again.
import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { invalidateTransactionsConfigCache } from "@/lib/transactions/config";

interface SnapshotShape {
  template?: Record<string, unknown> & { id?: string };
  filter_rules?: Array<Record<string, unknown>>;
  filter_groups?: Array<Record<string, unknown>>;
  extraction_rules?: Array<Record<string, unknown>>;
  exclusions?: Array<Record<string, unknown>>;
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const ctx = await requireTx("config");

    const { data: versionRow } = await ctx.supabase
      .from("transaction_config_versions")
      .select("*")
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (!versionRow) return NextResponse.json({ error: "Versión no encontrada" }, { status: 404 });

    const snapshot = versionRow.snapshot as SnapshotShape;
    const templateId = versionRow.entity_id ?? snapshot.template?.id;
    if (!templateId) {
      return NextResponse.json({ error: "La versión no contiene una plantilla restaurable" }, { status: 400 });
    }

    const { id: _i, status: _s, version: _v, published_at: _pa, published_by: _pb, created_at: _c, updated_at: _u, ...templateFields } =
      snapshot.template ?? {};

    const { error: tmplErr } = await ctx.supabase
      .from("transaction_templates")
      .update({
        ...templateFields,
        status: "DRAFT",
        updated_by: ctx.userId,
      })
      .eq("id", templateId)
      .eq("account_id", ctx.accountId);
    if (tmplErr) throw tmplErr;

    // Replace the rule set with the snapshot's (template-scoped rows).
    await ctx.supabase.from("transaction_filter_rules").delete().eq("template_id", templateId);
    await ctx.supabase.from("transaction_filter_groups").delete().eq("template_id", templateId);
    await ctx.supabase.from("transaction_extraction_rules").delete().eq("template_id", templateId);

    if (snapshot.filter_groups?.length) {
      await ctx.supabase.from("transaction_filter_groups").insert(
        snapshot.filter_groups.map((g) => ({ ...g, account_id: ctx.accountId })),
      );
    }
    if (snapshot.filter_rules?.length) {
      await ctx.supabase.from("transaction_filter_rules").insert(
        snapshot.filter_rules.map((r) => ({ ...r, account_id: ctx.accountId })),
      );
    }
    if (snapshot.extraction_rules?.length) {
      await ctx.supabase.from("transaction_extraction_rules").insert(
        snapshot.extraction_rules.map((r) => ({ ...r, account_id: ctx.accountId })),
      );
    }

    invalidateTransactionsConfigCache(ctx.accountId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
