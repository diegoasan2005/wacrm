// ============================================================
// Explicit audit entries for dashboard ACTIONS that are not
// covered by the DB triggers (verify / reject / reconcile /
// cancel / export / reprocess — spec §88). Credential values are
// never accepted here.
// ============================================================

import type { AccountContext } from "@/lib/auth/account";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function writeAudit(
  ctx: AccountContext,
  action: string,
  entity: string,
  entityId: string | null,
  notes?: string,
): Promise<void> {
  try {
    await ctx.supabase.from("transaction_audit_log").insert({
      account_id: ctx.accountId,
      user_id: ctx.userId,
      action,
      entity,
      entity_id: entityId,
      notes: notes ?? null,
    });
  } catch (err) {
    console.error("[transactions audit]", err);
  }
}

export function makeAudit(
  admin: SupabaseClient,
  accountId: string,
  userId: string | null,
): (action: string, entity: string, entityId: string | null, notes?: string) => Promise<void> {
  return async (action, entity, entityId, notes) => {
    try {
      await admin.from("transaction_audit_log").insert({
        account_id: accountId,
        user_id: userId,
        action,
        entity,
        entity_id: entityId,
        notes: notes ?? null,
      });
    } catch (err) {
      console.error("[transactions audit]", err);
    }
  };
}
