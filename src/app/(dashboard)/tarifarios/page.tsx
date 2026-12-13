"use client";

// Tarifarios — valor liquidable por servicio. SOLO admin+/owner
// ("no cualquiera lo debe ver" — owner request); el API también
// hace gate de rol.
import { useTranslations } from "next-intl";

import { RatesView } from "@/components/payroll/rates-view";
import { useAuth } from "@/hooks/use-auth";
import { hasMinRole } from "@/lib/auth/roles";
import { EmptyState } from "@/components/transactions/ui-bits";

export default function TarifariosPage() {
  const t = useTranslations("Payroll.rates");
  const { accountRole, loading } = useAuth();
  if (loading) return null;
  if (!accountRole || !hasMinRole(accountRole, "admin")) {
    return <EmptyState text={t("noAccess")} />;
  }
  return <RatesView />;
}
