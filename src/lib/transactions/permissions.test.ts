import { describe, expect, it } from "vitest";

import {
  canManageIntegration,
  canManageTransactionConfig,
  canOperateTransactions,
  canReconcile,
  canVerifyMovements,
  canViewAudit,
  canViewTransactions,
  canViewTransactionConfig,
} from "./permissions";

// Permission matrix (spec §5 / module decision D3):
//   viewer  — dashboard read-only
//   agent   — dashboard read-only
//   admin   — full dashboard actions + module configuration
//   owner   — everything incl. Microsoft credentials/activation

describe("transactions permission matrix", () => {
  it("dashboard reads are open to every role", () => {
    for (const role of ["viewer", "agent", "admin", "owner"] as const) {
      expect(canViewTransactions(role)).toBe(true);
    }
  });

  it("dashboard ACTIONS (verify/reconcile/operate/audit) are admin+", () => {
    for (const role of ["viewer", "agent"] as const) {
      expect(canVerifyMovements(role)).toBe(false);
      expect(canReconcile(role)).toBe(false);
      expect(canOperateTransactions(role)).toBe(false);
      expect(canViewAudit(role)).toBe(false);
    }
    for (const role of ["admin", "owner"] as const) {
      expect(canVerifyMovements(role)).toBe(true);
      expect(canReconcile(role)).toBe(true);
      expect(canOperateTransactions(role)).toBe(true);
      expect(canViewAudit(role)).toBe(true);
    }
  });

  it("module configuration is admin+ and NEVER viewer/agent", () => {
    expect(canManageTransactionConfig("viewer")).toBe(false);
    expect(canManageTransactionConfig("agent")).toBe(false);
    expect(canManageTransactionConfig("admin")).toBe(true);
    expect(canManageTransactionConfig("owner")).toBe(true);
    expect(canViewTransactionConfig("viewer")).toBe(false);
  });

  it("Microsoft credentials/activation are OWNER-only (spec §5)", () => {
    for (const role of ["viewer", "agent", "admin"] as const) {
      expect(canManageIntegration(role)).toBe(false);
    }
    expect(canManageIntegration("owner")).toBe(true);
  });
});
