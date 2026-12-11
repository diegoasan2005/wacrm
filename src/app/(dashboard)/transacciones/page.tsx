"use client";

// Dashboard de transacciones — independent top-level option (spec §4).
import { useCan } from "@/hooks/use-can";
import { TransactionsDashboard } from "@/components/transactions/transactions-dashboard";
import { EmptyState } from "@/components/transactions/ui-bits";
import { useTranslations } from "next-intl";

export default function TransaccionesPage() {
  const t = useTranslations("TxDashboard");
  const canView = useCan("view-transactions");
  if (!canView) {
    return <EmptyState text={t("noAccess")} />;
  }
  return <TransactionsDashboard />;
}
