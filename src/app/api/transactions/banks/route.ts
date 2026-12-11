// /api/transactions/banks — CRUD de entidades bancarias (spec §31).
import { collectionHandlers, } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";

const cfg = {
  table: "transaction_banks",
  action: "config" as const,
  wrapKey: "banks",
  rowKey: "bank",
  orderBy: { column: "name" as const, ascending: true },
};

export const GET = collectionHandlers(cfg).GET;
export const POST = collectionHandlers(cfg).POST;
