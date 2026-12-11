// /api/transactions/bank-accounts — CRUD de cuentas bancarias
// (spec §32). Lists embed the bank name for the table.
import { collectionHandlers, } from "@/lib/transactions/api";
import "@/lib/transactions/schemas";

const SELECT = "*, bank:transaction_banks(id, name)";

const cfg = {
  table: "transaction_bank_accounts",
  action: "config" as const,
  wrapKey: "bankAccounts",
  rowKey: "bankAccount",
  select: SELECT,
  orderBy: { column: "name" as const, ascending: true },
};

export const GET = collectionHandlers(cfg).GET;
export const POST = collectionHandlers(cfg).POST;
