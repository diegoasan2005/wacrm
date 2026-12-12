// ============================================================
// API toolkit for the transactions module: permission guard +
// tiny field-schema coercion + generic collection/item handlers.
//
// Every route validates role HERE (backend authorization, spec §5)
// and every query/update is scoped by ctx.accountId explicitly —
// RLS is the second layer, not the only one. Replaces the need
// for ~20 near-identical route files.
// ============================================================

import { NextResponse } from "next/server";
import { getCurrentAccount, ForbiddenError, toErrorResponse, type AccountContext } from "@/lib/auth/account";
import { getT } from "@/lib/i18n/translate";
import {
  canManageIntegration,
  canManageTransactionConfig,
  canOperateTransactions,
  canViewAudit,
  canViewTransactions,
} from "./permissions";

const t = getT("ApiTransactions");

// ------------------------------------------------------------
// Permission guard
// ------------------------------------------------------------

export type TxAction =
  | "view"       // dashboard reads (viewer+)
  | "operate"    // verify / reconcile / export / sync / audit (admin+)
  | "audit"      // audit log reads (admin+)
  | "config"     // module configuration (admin+)
  | "integration"; // Microsoft credentials + activation (owner)

export async function requireTx(action: TxAction): Promise<AccountContext> {
  const ctx = await getCurrentAccount();
  const ok =
    action === "view"
      ? canViewTransactions(ctx.role)
      : action === "operate"
        ? canOperateTransactions(ctx.role)
        : action === "audit"
          ? canViewAudit(ctx.role)
          : action === "config"
            ? canManageTransactionConfig(ctx.role)
            : canManageIntegration(ctx.role);
  if (!ok) throw new ForbiddenError(t("forbidden"));
  return ctx;
}

export { toErrorResponse };

// ------------------------------------------------------------
// Field schema — whitelist + coercion. Unknown keys are dropped;
// values are coerced to the declared type or rejected.
// ------------------------------------------------------------

type Coercer = (v: unknown) => unknown;

const str = (max = 500): Coercer => (v) => {
  if (typeof v !== "string") throw new Error("expected-string");
  const out = v.trim();
  if (out.length === 0 || out.length > max) throw new Error("expected-string");
  return out;
};
const strOrNull = (max = 500): Coercer => (v) => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string") throw new Error("expected-string");
  const out = v.trim();
  return out.length === 0 ? null : out.slice(0, max);
};
const bool: Coercer = (v) => typeof v === "boolean" && v;
const int = (min: number, max: number): Coercer => (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error("expected-int");
  return n;
};
const enumv = (values: readonly string[]): Coercer => (v) => {
  if (typeof v !== "string" || !values.includes(v)) throw new Error("expected-enum");
  return v;
};
const uuidOrNull: Coercer = (v) => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || !/^[0-9a-fA-F-]{36}$/.test(v)) throw new Error("expected-uuid");
  return v;
};
const uuid: Coercer = (v) => {
  if (typeof v !== "string" || !/^[0-9a-fA-F-]{36}$/.test(v)) throw new Error("expected-uuid");
  return v;
};
const strArray: Coercer = (v) => {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new Error("expected-array");
  return v as string[];
};
const dateOrNull: Coercer = (v) => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error("expected-date");
  return v;
};
const intOrNull = (min: number, max: number): Coercer => (v) => {
  if (v === null || v === undefined || v === "") return null;
  return int(min, max)(v);
};

export const F = { str, strOrNull, bool, int, intOrNull, enumv, uuid, uuidOrNull, strArray, dateOrNull };

/**
 * Pick + coerce allowed fields. Throws `FieldError` (message is the
 * offending key) when a provided value doesn't match its type.
 */
export function pickFields(
  body: unknown,
  schema: Record<string, Coercer>,
): Record<string, unknown> {
  if (typeof body !== "object" || body === null) throw new FieldError("");
  const out: Record<string, unknown> = {};
  for (const [key, coerce] of Object.entries(schema)) {
    if (!(key in (body as Record<string, unknown>))) continue;
    try {
      out[key] = coerce((body as Record<string, unknown>)[key]);
    } catch {
      throw new FieldError(key);
    }
  }
  return out;
}

export class FieldError extends Error {
  constructor(readonly field: string) {
    super(field ? t("fieldInvalid", { field }) : t("invalidBody"));
    this.name = "FieldError";
  }
}

export function fieldErrorResponse(err: unknown): NextResponse {
  if (err instanceof FieldError) return NextResponse.json({ error: err.message }, { status: 400 });
  return toErrorResponse(err);
}

/**
 * supabase-js errors are PLAIN OBJECTS (not Error instances) —
 * extract .message from anything so DB failures are actionable in
 * the UI (owner/admin-only config endpoints, no secrets involved).
 */
function dbDetail(error: unknown): string | null {
  if (typeof error === "object" && error !== null) {
    if ("message" in error) {
      const m = String((error as { message: unknown }).message);
      if (m.length > 0) return m;
    }
    // Empty-message / empty-object error (network or gateway failure
    // toward Supabase): a visible hint beats a silent null — the UI
    // appends its own HTTP status anyway.
    try {
      const j = JSON.stringify(error);
      if (j && j !== "{}") return j.slice(0, 300);
    } catch { /* circular */ }
    return "fallo de red o del servidor de base de datos (sin detalle)";
  }
  return null;
}

function dbErrorResponse(error: unknown, fallback: string): NextResponse {
  const detail = dbDetail(error);
  return NextResponse.json(
    { error: detail ? fallback + ": " + detail : fallback },
    { status: 500 },
  );
}

// ------------------------------------------------------------
// Generic handlers
// ------------------------------------------------------------

interface CrudConfig {
  table: string;
  action: TxAction;
  /** Response wrapper key for lists (e.g. "banks"). */
  wrapKey: string;
  /** Response wrapper key for one row (defaults to wrapKey singular slice). */
  rowKey?: string;
  orderBy?: { column: string; ascending?: boolean };
  select?: string;
  /** Extra validation before insert; return a NextResponse to reject. */
  beforeInsert?: (ctx: AccountContext, row: Record<string, unknown>) => Promise<NextResponse | null>;
  beforeUpdate?: (ctx: AccountContext, row: Record<string, unknown>) => Promise<NextResponse | null>;
  /** Columns stripped on UPDATE (versions, publish stamps…). */
  immutable?: string[];
}

export function collectionHandlers(cfg: CrudConfig) {
  return {
    async GET() {
      try {
        const ctx = await requireTx(cfg.action);
        let query = ctx.supabase
          .from(cfg.table)
          .select(cfg.select ?? "*")
          .eq("account_id", ctx.accountId);
        if (cfg.orderBy) {
          query = query.order(cfg.orderBy.column, { ascending: cfg.orderBy.ascending ?? true });
        }
        const { data, error } = await query;
        if (error) {
          console.error(`[GET /api/transactions/${cfg.table}]`, error);
          return NextResponse.json({ error: t("loadFailed") }, { status: 500 });
        }
        return NextResponse.json({ [cfg.wrapKey]: data });
      } catch (err) {
        return toErrorResponse(err);
      }
    },

    async POST(request: Request) {
      try {
        const ctx = await requireTx(cfg.action);
        const body = await request.json().catch(() => null);
        if (!body) return NextResponse.json({ error: t("invalidBody") }, { status: 400 });
        const schema = SCHEMA_REGISTRY.get(cfg.table);
        if (!schema) throw new Error(`No schema registered for ${cfg.table}`);
        const parsed = pickFields(body, schema);
        if (cfg.beforeInsert) {
          const reject = await cfg.beforeInsert(ctx, parsed);
          if (reject) return reject;
        }
        const { data, error } = await ctx.supabase
          .from(cfg.table)
          .insert({ ...parsed, account_id: ctx.accountId, created_by: ctx.userId, updated_by: ctx.userId })
          .select(cfg.select ?? "*")
          .single();
        if (error) {
          console.error(`[POST /api/transactions/${cfg.table}]`, error);
          if (error.code === "23505") {
            return NextResponse.json({ error: t("duplicate") }, { status: 409 });
          }
          return dbErrorResponse(error, t("saveFailed"));
        }
        return NextResponse.json({ [cfg.rowKey ?? cfg.wrapKey.replace(/s$/, "")]: data }, { status: 201 });
      } catch (err) {
        return fieldErrorResponse(err);
      }
    },
  };
}

export function itemHandlers(cfg: CrudConfig) {
  return {
    async PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
      try {
        const { id } = await params;
        const ctx = await requireTx(cfg.action);
        const body = await request.json().catch(() => null);
        if (!body) return NextResponse.json({ error: t("invalidBody") }, { status: 400 });
        const schema = SCHEMA_REGISTRY.get(cfg.table);
        if (!schema) throw new Error(`No schema registered for ${cfg.table}`);
        const parsed = pickFields(body, schema);
        for (const col of cfg.immutable ?? []) delete parsed[col];
        if (Object.keys(parsed).length === 0) return NextResponse.json({ ok: true });
        if (cfg.beforeUpdate) {
          const reject = await cfg.beforeUpdate(ctx, parsed);
          if (reject) return reject;
        }
        const { data, error } = await ctx.supabase
          .from(cfg.table)
          .update({ ...parsed, updated_by: ctx.userId })
          .eq("id", id)
          .eq("account_id", ctx.accountId)
          .select(cfg.select ?? "*")
          .maybeSingle();
        if (error) {
          console.error(`[PATCH /api/transactions/${cfg.table}]`, error);
          if (error.code === "23505") {
            return NextResponse.json({ error: t("duplicate") }, { status: 409 });
          }
          return dbErrorResponse(error, t("saveFailed"));
        }
        if (!data) return NextResponse.json({ error: t("notFound") }, { status: 404 });
        return NextResponse.json({ [cfg.rowKey ?? cfg.wrapKey.replace(/s$/, "")]: data });
      } catch (err) {
        return fieldErrorResponse(err);
      }
    },

    async DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
      try {
        const { id } = await params;
        const ctx = await requireTx(cfg.action);
        const { error } = await ctx.supabase
          .from(cfg.table)
          .delete()
          .eq("id", id)
          .eq("account_id", ctx.accountId);
        if (error) {
          // 23503 = FK RESTRICT — related history blocks the delete
          // (spec §31: never destroy entities with movements).
          if (error.code === "23503") {
            return NextResponse.json({ error: t("relatedRecords") }, { status: 409 });
          }
          console.error(`[DELETE /api/transactions/${cfg.table}]`, error);
          return dbErrorResponse(error, t("deleteFailed"));
        }
        return NextResponse.json({ ok: true });
      } catch (err) {
        return toErrorResponse(err);
      }
    },
  };
}

// ------------------------------------------------------------
// Schema registry — one place maps each table to its coercible
// fields (insert + update share it; immutable columns are stripped
// per-route).
// ------------------------------------------------------------

export const SCHEMA_REGISTRY = new Map<string, Record<string, Coercer>>();

export function registerSchema(table: string, schema: Record<string, Coercer>): void {
  SCHEMA_REGISTRY.set(table, schema);
}
