// ============================================================
// /api/transactions/seed — "Cargar datos iniciales" (spec §17, §93)
// and the approved "Cargar configuración de Bancolombia".
//
// Body (both optional, per account only — multi-tenant, no seeding):
//   {}                       → integration reference + Bancolombia bank
//   { recommended: true }    → + authorized sender, base DRAFT template
//                              and extraction rules (illustrative
//                              regexes — validate in the Simulator
//                              before publishing, spec §91)
//
// The Client Secret NEVER travels here; it is ingested via the
// "Actualizar secreto" action. Idempotent: existing rows are kept.
// ============================================================

import { NextResponse } from "next/server";
import { requireTx } from "@/lib/transactions/api";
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

// Recommended configuration (created as EDITABLE DRAFT data; nothing
// processes until the template is validated in the Simulator and
// published by the user).
const RECOMMENDED_SENDER = {
  name: "Bancolombia (dominio oficial)",
  description: "Remitente autorizado por dominio — ajusta o agrega la dirección exacta si tus correos usan otra",
  domain: "bancolombia.com.co",
  match_type: "DOMAIN",
  allow_subdomains: true,
};

const RECOMMENDED_TEMPLATE = {
  name: "Bancolombia — Notificación de ingreso (base)",
  description: "Plantilla base con regex ilustrativas — valida en el Simulador con un correo real y publica (APLICAR)",
  movement_type: "TRANSFERENCIA_RECIBIDA",
  required_fields: ["AMOUNT"],
  status: "DRAFT",
};

// One inclusion rule with alternation covers the notification
// variants without needing OR groups.
const RECOMMENDED_FILTER_RULE = {
  name: "Es una notificación de ingreso",
  field: "NORMALIZED_TEXT",
  operator: "REGEX",
  value: "recibiste|transferencia recibida|consignaci(o|ó)n|abono",
  rule_type: "INCLUSION",
  ignore_accents: true,
};

// Validated against REAL Bancolombia notification bodies (2026-12-12,
// owner-provided, structurally anonymized):
//   "Bancolombia: CARLOS, recibiste una transferencia de MARIA FERNANDA
//    LOPEZ por $385,000.00 en tu cuenta *8511 conectada a la llave
//    1087985245 el 11/12/26 a las 19:11. ..."
//   "Bancolombia: Recibiste una transferencia por $55,000 de ANA TORRES
//    en tu cuenta **8511, el 10/12/2026 a las 11:08. ..."
// Notes: amounts are COP_EN ($385,000.00 — comma thousands); dates come
// as dd/mm/yy AND dd/mm/yyyy; the payer sits in TWO positions
// (…de NOMBRE por $X / …por $X de NOMBRE en tu cuenta); the "llave"
// is the dedupe reference. Year 26 → 2026 handled by parseDate.
const RECOMMENDED_EXTRACTION_RULES: Array<{
  name: string;
  target_field: string;
  pattern: string;
  data_type: string;
  expected_format?: string;
  transformation: string;
  is_required?: boolean;
  priority: number;
}> = [
  {
    name: "Valor (por $…)",
    target_field: "AMOUNT",
    pattern: "por\\s+\\$?\\s*([\\d.,]+)",
    data_type: "AMOUNT",
    expected_format: "COP_EN",
    transformation: "CURRENCY_INT",
    is_required: true,
    priority: 100,
  },
  {
    name: "Fecha (el dd/mm/aa)",
    target_field: "DATE",
    pattern: "\\bel\\s+(\\d{1,2}/\\d{1,2}/\\d{2,4})",
    data_type: "DATE",
    transformation: "DATE_CONVERT",
    priority: 110,
  },
  {
    name: "Hora (a las HH:mm)",
    target_field: "TIME",
    pattern: "(?:hora|a\\s+las)\\s*:?\\s*(\\d{1,2}:\\d{2}(?::\\d{2})?)",
    data_type: "TIME",
    transformation: "TIME_CONVERT",
    priority: 110,
  },
  {
    name: "Cuenta (*8511)",
    target_field: "LAST_DIGITS",
    pattern: "(?:cuenta|terminada\\s+en)\\s*:?\\s*[*Xx\\s]*(\\d{4})\\b",
    data_type: "TEXT",
    transformation: "NONE",
    priority: 120,
  },
  {
    name: "Llave (referencia)",
    target_field: "REFERENCE",
    pattern: "llave\\s*:?\\s*(\\d+)",
    data_type: "TEXT",
    transformation: "NONE",
    priority: 130,
  },
  {
    name: "Cliente (transferencia de … por $)",
    target_field: "PAYER_NAME",
    pattern: "transferencia\\s+de\\s+([^,\\r\\n]+?)\\s+por\\s+\\$",
    data_type: "TEXT",
    transformation: "TRIM",
    priority: 140,
  },
  {
    name: "Cliente (por $X de … en tu cuenta)",
    target_field: "PAYER_NAME",
    pattern: "\\$\\s?[\\d.,]+\\s+de\\s+([^,\\r\\n]+?)\\s+en\\s+tu\\s+cuenta",
    data_type: "TEXT",
    transformation: "TRIM",
    priority: 141,
  },
];

/** Names this seed owns — re-running replaces exactly these rows
 *  (the template is DRAFT, so rewriting them is always safe), leaving
 *  any user-created rules untouched. */
const RECOMMENDED_RULE_NAMES = RECOMMENDED_EXTRACTION_RULES.map((r) => r.name);
const LEGACY_RULE_NAMES = [
  "Valor recibido",
  "Fecha de la operación",
  "Hora de la operación",
  "Últimos dígitos de la cuenta",
  "Referencia o comprobante",
  "Nombre de quien paga",
];

export async function POST(request: Request) {
  try {
    const ctx = await requireTx("integration");
    const body = (await request.json().catch(() => ({}))) as { recommended?: boolean };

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
    let bankId = bank?.id as string | undefined;
    if (!bankId) {
      const { data: created, error } = await ctx.supabase
        .from("transaction_banks")
        .insert({ ...SEED_BANK, account_id: ctx.accountId, created_by: ctx.userId, updated_by: ctx.userId })
        .select("id")
        .single();
      if (error) throw error;
      bankId = created.id;
    }

    // Recommended configuration (approved by the owner): sender +
    // base DRAFT template + extraction rules. Idempotent by name.
    const created = { sender: false, template: false, rules: 0, filter_rule: false };
    if (body.recommended) {
      const { data: sender } = await ctx.supabase
        .from("transaction_senders")
        .select("id")
        .eq("account_id", ctx.accountId)
        .ilike("name", RECOMMENDED_SENDER.name)
        .maybeSingle();
      if (!sender) {
        const { error } = await ctx.supabase.from("transaction_senders").insert({
          ...RECOMMENDED_SENDER,
          bank_id: bankId,
          account_id: ctx.accountId,
          priority: 100,
          is_active: true,
          created_by: ctx.userId,
          updated_by: ctx.userId,
        });
        if (error) throw error;
        created.sender = true;
      }

      const { data: template } = await ctx.supabase
        .from("transaction_templates")
        .select("id")
        .eq("account_id", ctx.accountId)
        .ilike("name", RECOMMENDED_TEMPLATE.name)
        .maybeSingle();
      let templateId = template?.id as string | undefined;
      if (!templateId) {
        const { data: createdTemplate, error } = await ctx.supabase
          .from("transaction_templates")
          .insert({
            ...RECOMMENDED_TEMPLATE,
            bank_id: bankId,
            account_id: ctx.accountId,
            version: 1,
            priority: 100,
            created_by: ctx.userId,
            updated_by: ctx.userId,
          })
          .select("id")
          .single();
        if (error) throw error;
        templateId = createdTemplate.id;
        created.template = true;
      }

      // The approved dedicated-folder workflow: the Hotmail rule that
      // files bank mail into the folder IS the filter → trust the
      // folder (skips the authorized-sender gate; toggleable in
      // Configuración general).
      const { data: settingsRow } = await ctx.supabase
        .from("transaction_settings")
        .select("account_id")
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (!settingsRow) {
        const { error } = await ctx.supabase
          .from("transaction_settings")
          .insert({ account_id: ctx.accountId, trust_folder_content: true });
        if (error) throw error;
      } else {
        const { error } = await ctx.supabase
          .from("transaction_settings")
          .update({ trust_folder_content: true })
          .eq("account_id", ctx.accountId);
        if (error) throw error;
      }

      const { count: ruleCount } = await ctx.supabase
        .from("transaction_filter_rules")
        .select("id", { count: "exact", head: true })
        .eq("account_id", ctx.accountId)
        .eq("template_id", templateId)
        .eq("name", RECOMMENDED_FILTER_RULE.name);
      if ((ruleCount ?? 0) === 0) {
        const { error } = await ctx.supabase.from("transaction_filter_rules").insert({
          ...RECOMMENDED_FILTER_RULE,
          template_id: templateId,
          bank_id: bankId,
          account_id: ctx.accountId,
          priority: 100,
          is_active: true,
          created_by: ctx.userId,
          updated_by: ctx.userId,
        });
        if (error) throw error;
        created.filter_rule = true;
      }

      // Extraction rules — the seed OWNS the recommended set: re-running
      // replaces exactly those rows (current + legacy names) with the
      // validated definitions, leaving user-created rules untouched.
      // The template is DRAFT so this rewrite is always safe.
      const { data: ownedRules } = await ctx.supabase
        .from("transaction_extraction_rules")
        .select("id")
        .eq("account_id", ctx.accountId)
        .eq("template_id", templateId)
        .in("name", [...RECOMMENDED_RULE_NAMES, ...LEGACY_RULE_NAMES]);
      if (ownedRules && ownedRules.length > 0) {
        const { error } = await ctx.supabase
          .from("transaction_extraction_rules")
          .delete()
          .in(
            "id",
            ownedRules.map((r) => r.id),
          );
        if (error) throw error;
      }
      const { error: insertErr } = await ctx.supabase.from("transaction_extraction_rules").insert(
        RECOMMENDED_EXTRACTION_RULES.map((rule) => ({
          ...rule,
          expected_format: rule.expected_format ?? "COP_ES",
          flags: "i",
          capture_group: 1,
          source_field: "BODY",
          is_active: true,
          template_id: templateId,
          bank_id: bankId,
          account_id: ctx.accountId,
          created_by: ctx.userId,
          updated_by: ctx.userId,
        })),
      );
      if (insertErr) throw insertErr;
      created.rules = RECOMMENDED_EXTRACTION_RULES.length;
    }

    invalidateTransactionsConfigCache(ctx.accountId);
    return NextResponse.json({ ok: true, created });
  } catch (err) {
    // Admin-only endpoint, no secrets involved — surface the DB error
    // verbatim so an unapplied migration (e.g. 068's trust column) is
    // actionable instead of a generic "internal error".
    console.error("[POST /api/transactions/seed]", err);
    const detail =
      err instanceof Error && err.message ? err.message : null;
    return NextResponse.json(
      {
        error: detail
          ? `No se pudo cargar la configuración inicial: ${detail}`
          : "No se pudo cargar la configuración inicial",
      },
      { status: 500 },
    );
  }
}
