"use client";

// Liquidaciones — comisiones por especialista. Admin+ gestiona;
// agente (si la opción le es visible) solo ve las suyas, lectura.
import { LiquidationsView } from "@/components/payroll/liquidations-view";

export default function LiquidacionesPage() {
  return <LiquidationsView />;
}
