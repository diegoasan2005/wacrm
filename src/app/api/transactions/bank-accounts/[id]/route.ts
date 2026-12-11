// /api/transactions/bank-accounts/[id]
import { itemHandlers } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";

const item = itemHandlers({
  table: "transaction_bank_accounts",
  action: "config",
  wrapKey: "bankAccounts",
  rowKey: "bankAccount",
  select: "*, bank:transaction_banks(id, name)",
});

export const PATCH = item.PATCH;
export const DELETE = item.DELETE;
