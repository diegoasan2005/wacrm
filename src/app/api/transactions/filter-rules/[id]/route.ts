// /api/transactions/filter-rules/[id]
import { itemHandlers } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";

const item = itemHandlers({
  table: "transaction_filter_rules",
  action: "config",
  wrapKey: "filterRules",
  rowKey: "filterRule",
});

export const PATCH = item.PATCH;
export const DELETE = item.DELETE;
