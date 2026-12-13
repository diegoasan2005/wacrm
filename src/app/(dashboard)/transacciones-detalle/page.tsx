"use client";

// Transacciones Detalle — same dashboard with ALL filters unlocked;
// /transacciones is the today-only view (owner request).
import { useCan } from "@/hooks/use-can";
import { TransactionsDashboard } from "@/components/transactions/transactions-dashboard";
import { EmptyState } from "@/components/transactions/ui-bits";
import { useTranslations } from "next-intl";

export default function TransaccionesDetallePage() {
  const t = useTranslations("TxDashboard");
  const canView = useCan("view-transactions");
  if (!canView) {
    return <EmptyState text={t("noAccess")} />;
  }
  return <TransactionsDashboard variant="full" />;
}
