"use client";

// Agenda Detalle — análisis financiero de servicios. SOLO admin+
// (la página y el API lo refuerzan).
import { useTranslations } from "next-intl";

import { ServiceAnalysisView } from "@/components/payroll/service-analysis-view";
import { useAuth } from "@/hooks/use-auth";
import { hasMinRole } from "@/lib/auth/roles";
import { EmptyState } from "@/components/transactions/ui-bits";

export default function AgendaDetallePage() {
  const t = useTranslations("Payroll.rates");
  const { accountRole, loading } = useAuth();
  if (loading) return null;
  if (!accountRole || !hasMinRole(accountRole, "admin")) {
    return <EmptyState text={t("noAccess")} />;
  }
  return <ServiceAnalysisView />;
}
