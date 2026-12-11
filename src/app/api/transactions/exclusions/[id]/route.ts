// /api/transactions/exclusions/[id]
import { itemHandlers } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";

const item = itemHandlers({
  table: "transaction_exclusions",
  action: "config",
  wrapKey: "exclusions",
  rowKey: "exclusion",
});

export const PATCH = item.PATCH;
export const DELETE = item.DELETE;
