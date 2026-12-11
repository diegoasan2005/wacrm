// ============================================================
// Transactions permission matrix — single source of truth for what
// each role can do in the bank-transactions module (spec §5).
//
// Pure and unit-testable, like `@/lib/auth/roles` and
// `@/lib/appointments/permissions`. UI gates AND API routes call
// these predicates; the database re-enforces the same split via
// RLS (migrations 065–067), so a bypassed client cannot escalate:
//
//   owner  — everything, incl. Microsoft credentials and the
//            integration on/off switch.
//   admin  — full dashboard actions (verify, reject, reconcile,
//            export, manual sync, reprocess) + module configuration
//            (banks, accounts, mailboxes, rules, templates,
//            simulator).
//   agent  — dashboard read-only.
//   viewer — dashboard read-only.
//
// Hiding the nav option (role_nav_config) only declutters the
// sidebar — these predicates are what actually protect data.
// ============================================================

import { hasMinRole, type AccountRole } from '@/lib/auth/roles';

/** Consult dashboard, transactions, detail, origin email metadata. */
export function canViewTransactions(role: AccountRole): boolean {
  return hasMinRole(role, 'viewer');
}

/** Verify / reject / mark movements, associate contacts and deals. */
export function canVerifyMovements(role: AccountRole): boolean {
  return hasMinRole(role, 'admin');
}

/** Reconcile (total/partial) and annul reconciliations. */
export function canReconcile(role: AccountRole): boolean {
  return hasMinRole(role, 'admin');
}

/** Export CSV, manual sync, reprocess, audit history. */
export function canOperateTransactions(role: AccountRole): boolean {
  return hasMinRole(role, 'admin');
}

/** View the transaction audit log. */
export function canViewAudit(role: AccountRole): boolean {
  return hasMinRole(role, 'admin');
}

/** Open Configuración de transacciones at all (consult config). */
export function canViewTransactionConfig(role: AccountRole): boolean {
  return hasMinRole(role, 'admin');
}

/** Manage banks, bank accounts, mailboxes, senders, rules,
 *  exclusions, regexes, templates, simulator, publish/apply. */
export function canManageTransactionConfig(role: AccountRole): boolean {
  return hasMinRole(role, 'admin');
}

/**
 * Owner only: Microsoft credentials (ingest/rotate the Client
 * Secret), and activating/deactivating the integration (spec §5:
 * "Un usuario con acceso únicamente al Dashboard no deberá poder
 * consultar ni modificar credenciales").
 */
export function canManageIntegration(role: AccountRole): boolean {
  return role === 'owner';
}
