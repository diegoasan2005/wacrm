// /api/transactions/filter-groups — grupos de condiciones AND/OR.
import { collectionHandlers, } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";

const cfg = {
  table: "transaction_filter_groups",
  action: "config" as const,
  wrapKey: "filterGroups",
  rowKey: "filterGroup",
  orderBy: { column: "priority" as const, ascending: true },
};

export const GET = collectionHandlers(cfg).GET;
export const POST = collectionHandlers(cfg).POST;
