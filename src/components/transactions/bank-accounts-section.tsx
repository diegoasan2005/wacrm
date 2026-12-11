"use client";

// Cuentas bancarias (spec §32) + relación N:M con correos
// (mismo tab: la relación se edita por cuenta desde aquí).
import { useCallback, useEffect, useState } from "react";
import { Link2, Loader2, Unlink } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCan } from "@/hooks/use-can";
import { StatusBadge } from "./ui-bits";
import { ResourceManager } from "./resource-manager";
import type { TransactionBankAccount } from "@/types/transactions";

interface Relation {
  id: string;
  bank_account_id: string;
  email_connection_id: string;
}

export function BankAccountsSection() {
  const t = useTranslations("TxConfig.accounts");
  const tCommon = useTranslations("Tx.common");
  const tTypes = useTranslations("Tx.accountTypes");
  const canManage = useCan("manage-transactions");
  const [relations, setRelations] = useState<Relation[]>([]);
  const [connections, setConnections] = useState<Array<{ id: string; email: string }>>([]);
  const [relOpen, setRelOpen] = useState(false);
  const [relAccount, setRelAccount] = useState<TransactionBankAccount | null>(null);
  const [relChoice, setRelChoice] = useState("");
  const [relBusy, setRelBusy] = useState(false);

  const loadRelations = useCallback(async () => {
    const [relRes, connRes] = await Promise.all([
      fetch("/api/transactions/bank-account-emails", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
      fetch("/api/transactions/connections", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
    ]);
    setRelations((relRes.relations as Relation[]) ?? []);
    setConnections((connRes.connections as Array<{ id: string; email: string }>) ?? []);
  }, []);

  useEffect(() => {
    void loadRelations();
  }, [loadRelations]);

  const addRelation = async () => {
    if (!relAccount || !relChoice) return;
    setRelBusy(true);
    try {
      const res = await fetch("/api/transactions/bank-account-emails", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bank_account_id: relAccount.id, email_connection_id: relChoice }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      toast.success(tCommon("done"));
      setRelOpen(false);
      setRelChoice("");
      await loadRelations();
    } finally {
      setRelBusy(false);
    }
  };

  const removeRelation = async (id: string) => {
    const res = await fetch(`/api/transactions/bank-account-emails?id=${id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error(tCommon("actionError"));
      return;
    }
    await loadRelations();
  };

  return (
    <div className="space-y-6">
      <ResourceManager<TransactionBankAccount>
        listKey="bankAccounts"
        rowKey="bankAccount"
        endpoint="/api/transactions/bank-accounts"
        canManage={canManage}
        fields={[
          { key: "bank_id", label: tCommon("bank"), type: "bank", required: true },
          { key: "name", label: t("name"), type: "text", required: true },
          { key: "internal_code", label: t("internalCode"), type: "text" },
          { key: "type", label: t("type"), type: "select", defaultValue: "AHORROS", required: true,
            options: ["AHORROS", "CORRIENTE", "BILLETERA_DIGITAL", "DEPOSITO_ELECTRONICO", "OTRO"].map((v) => ({ value: v, label: tTypes(v) })) },
          { key: "holder_name", label: t("holder"), type: "text" },
          { key: "holder_document", label: t("holderDoc"), type: "text" },
          { key: "last_digits", label: t("lastDigits"), type: "text", hint: t("lastDigitsHint") },
          { key: "masked_number", label: t("maskedNumber"), type: "text", placeholder: "****1234" },
          { key: "currency", label: tCommon("currency"), type: "text", defaultValue: "COP" },
          { key: "process_from_date", label: t("processFrom"), type: "date" },
          { key: "is_active", label: tCommon("active"), type: "switch", defaultValue: true },
          { key: "notes", label: tCommon("notes"), type: "textarea", wide: true },
        ]}
        columns={[
          { key: "name", label: t("name"), render: (r) => (
            <div>
              <p className="font-medium text-foreground">{r.name}</p>
              <p className="text-xs text-muted-foreground">{r.bank?.name ?? "—"}</p>
            </div>
          ) },
          { key: "type", label: t("type"), render: (r) => tTypes(r.type) },
          { key: "digits", label: t("lastDigits"), render: (r) => (
            <span className="font-mono text-xs">{r.masked_number ?? (r.last_digits ? `****${r.last_digits}` : "—")}</span>
          ) },
          { key: "active", label: tCommon("status"), render: (r) => (
            <StatusBadge tone={r.is_active ? "green" : "gray"}>{r.is_active ? tCommon("active") : tCommon("inactive")}</StatusBadge>
          ) },
        ]}
        labels={{
          title: t("title"),
          description: t("description"),
          newItem: t("new"),
          editItem: t("edit"),
          empty: t("empty"),
          deleteConfirm: t("deleteConfirm"),
          save: tCommon("save"),
          cancel: tCommon("cancel"),
        }}
        extraRowActions={(row) => (
          <Button
            variant="ghost"
            size="icon-sm"
            title={t("relations")}
            onClick={() => {
              setRelAccount(row);
              setRelOpen(true);
            }}
          >
            <Link2 className="h-4 w-4" />
          </Button>
        )}
      />

      <Dialog open={relOpen} onOpenChange={setRelOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("relationsTitle", { name: relAccount?.name ?? "" })}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <ul className="space-y-1.5">
              {relations
                .filter((r) => r.bank_account_id === relAccount?.id)
                .map((r) => {
                  const conn = connections.find((c) => c.id === r.email_connection_id);
                  return (
                    <li key={r.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-1.5 text-sm">
                      <span>{conn?.email ?? r.email_connection_id}</span>
                      {canManage ? (
                        <Button variant="ghost" size="icon-sm" onClick={() => removeRelation(r.id)}>
                          <Unlink className="h-4 w-4" />
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              {relations.filter((r) => r.bank_account_id === relAccount?.id).length === 0 ? (
                <li className="text-sm text-muted-foreground">{t("noRelations")}</li>
              ) : null}
            </ul>
            {canManage && connections.length > 0 ? (
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Select
                    items={connections.map((c) => ({ value: c.id, label: c.email }))}
                    value={relChoice}
                    onValueChange={(v) => setRelChoice(v ?? "")}
                  >
                    <SelectTrigger className="w-full bg-muted">
                      <SelectValue placeholder={t("pickConnection")}>
                        {relChoice ? connections.find((c) => c.id === relChoice)?.email : null}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {connections.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.email}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button onClick={addRelation} disabled={!relChoice || relBusy}>
                  {relBusy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                  {t("addRelation")}
                </Button>
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRelOpen(false)}>
              {tCommon("close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
