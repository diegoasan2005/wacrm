// /api/transactions/templates/[id]
import { itemHandlers } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";

const item = itemHandlers({
  table: "transaction_templates",
  action: "config",
  wrapKey: "templates",
  rowKey: "template",
  immutable: ["version", "published_at", "published_by"],
});

export const PATCH = item.PATCH;
export const DELETE = item.DELETE;
