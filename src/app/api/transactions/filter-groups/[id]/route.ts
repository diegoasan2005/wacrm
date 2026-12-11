// /api/transactions/filter-groups/[id]
import { itemHandlers } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";

const item = itemHandlers({
  table: "transaction_filter_groups",
  action: "config",
  wrapKey: "filterGroups",
  rowKey: "filterGroup",
});

export const PATCH = item.PATCH;
export const DELETE = item.DELETE;
