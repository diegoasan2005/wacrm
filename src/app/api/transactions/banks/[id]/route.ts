// /api/transactions/banks/[id]
import { itemHandlers } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";

const item = itemHandlers({
  table: "transaction_banks",
  action: "config",
  wrapKey: "banks",
  rowKey: "bank",
});

export const PATCH = item.PATCH;
export const DELETE = item.DELETE;
