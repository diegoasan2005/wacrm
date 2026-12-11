// /api/transactions/regex-rules/[id]
import { itemHandlers } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";

const item = itemHandlers({
  table: "transaction_extraction_rules",
  action: "config",
  wrapKey: "regexRules",
  rowKey: "regexRule",
});

export const PATCH = item.PATCH;
export const DELETE = item.DELETE;
