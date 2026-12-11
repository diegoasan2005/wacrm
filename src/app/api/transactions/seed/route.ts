// ============================================================
// /api/transactions/seed — "Cargar datos iniciales" (spec §17, §93).
// Inserts the NON-CONFIDENTIAL Microsoft Entra ID reference values
// and the Bancolombia bank entity into the CURRENT account only
// (multi-tenant project — no cross-account seeding). The Client
// Secret is NEVER part of this payload; it is entered later via
// the "Actualizar secreto" action.
// Idempotent: re-running updates the reference values in place.
// ============================================================

import { NextResponse } from "next/server";
import { requireTx, toErrorResponse } from "@/lib/transactions/api";
import { invalidateTransactionsConfigCache } from "@/lib/transactions/config";

// Reference data published by the account owner (not secrets).
const SEED_INTEGRATION = {
  name: "Bancolombia Movimientos",
  description: "App registrada en Microsoft Entra ID para notificaciones de movimientos (cuentas personales)",
  client_id: "db997b9e-4298-4794-9e40-435c45739a09",
  object_id: "e4c17b88-baa8-4d59-bf9f-0fa2d5f1c5ad",
  directory_id: "b31c9a32-bd6d-4a1f-a8de-5670416bdaa8",
  tenant_id: "consumers",
  default_folder: "BANCOLOMBIA_MOVIMIENTOS",
  sync_interval_minutes: 5,
};

const SEED_BANK = {
  code: "BANCOLOMBIA",
  name: "Bancolombia",
  short_name: "Bancolombia",
  country: "CO",
  currency: "COP",
  website: "https://www.bancolombia.com.co",
  color: "#FFD100",
  description: "Entidad bancaria colombiana — notificaciones de transferencias y consignaciones recibidas",
};

export async function POST() {
  try {
    const ctx = await requireTx("integration");

    // Integration — update the existing row or create the first one.
    const { data: existing } = await ctx.supabase
      .from("transaction_microsoft_integrations")
      .select("id")
      .eq("account_id", ctx.accountId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (existing) {
      const { error } = await ctx.supabase
        .from("transaction_microsoft_integrations")
        .update({ ...SEED_INTEGRATION, updated_by: ctx.userId })
        .eq("id", existing.id)
        .eq("account_id", ctx.accountId);
      if (error) throw error;
    } else {
      const { error } = await ctx.supabase
        .from("transaction_microsoft_integrations")
        .insert({ ...SEED_INTEGRATION, account_id: ctx.accountId, created_by: ctx.userId, updated_by: ctx.userId });
      if (error) throw error;
    }

    // Bank — create only when absent (unique by name per account).
    const { data: bank } = await ctx.supabase
      .from("transaction_banks")
      .select("id")
      .eq("account_id", ctx.accountId)
      .ilike("name", SEED_BANK.name)
      .maybeSingle();
    if (!bank) {
      const { error } = await ctx.supabase
        .from("transaction_banks")
        .insert({ ...SEED_BANK, account_id: ctx.accountId, created_by: ctx.userId, updated_by: ctx.userId });
      if (error) throw error;
    }

    invalidateTransactionsConfigCache(ctx.accountId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
