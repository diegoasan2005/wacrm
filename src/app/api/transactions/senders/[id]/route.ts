// /api/transactions/senders/[id]
import { itemHandlers } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";

const item = itemHandlers({
  table: "transaction_senders",
  action: "config",
  wrapKey: "senders",
  rowKey: "sender",
});

export const PATCH = item.PATCH;
export const DELETE = item.DELETE;
