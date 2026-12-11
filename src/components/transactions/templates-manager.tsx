"use client";

// Plantillas de procesamiento (spec §45, §56): CRUD + duplicar +
// PREVIEW (detalle) + APLICAR (publica versión, snapshot) +
// restaurar versiones. Plantillas no validadas permanecen DRAFT /
// DISABLED y jamás procesan en producción.
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Copy, Loader2, RotateCcw, Send } from "lucide-react";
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
import { useCan } from "@/hooks/use-can";
import { EmptyState, Loading, StatusBadge, TxPanelHead } from "./ui-bits";
import { ResourceManager } from "./resource-manager";
import type { TransactionConfigVersion, TransactionTemplate } from "@/types/transactions";

export function TemplatesManager() {
  const t = useTranslations("TxConfig.templates");
  const tCommon = useTranslations("Tx.common");
  const tMov = useTranslations("Tx.movementTypes");
  const canManage = useCan("manage-transactions");
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState<TransactionTemplate | null>(null);
  const [versions, setVersions] = useState<TransactionConfigVersion[] | null>(null);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/transactions/templates", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      void data;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const publish = async (template: TransactionTemplate) => {
    if (!window.confirm(t("publishConfirm", { name: template.name }))) return;
    setBusy(template.id);
    try {
      const res = await fetch(`/api/transactions/templates/${template.id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      toast.success(t("published", { version: data.version }));
      await load();
    } finally {
      setBusy(null);
    }
  };

  const duplicate = async (template: TransactionTemplate) => {
    setBusy(template.id);
    try {
      const res = await fetch("/api/transactions/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ duplicate_of: template.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      toast.success(tCommon("done"));
      await load();
    } finally {
      setBusy(null);
    }
  };

  const openVersions = async (template: TransactionTemplate) => {
    setPreview(template);
    setVersionsLoading(true);
    try {
      const res = await fetch(
        `/api/transactions/versions?entity_type=TEMPLATE&entity_id=${template.id}`,
        { cache: "no-store" },
      );
      const data = await res.json().catch(() => ({}));
      setVersions((data.versions as TransactionConfigVersion[]) ?? []);
    } finally {
      setVersionsLoading(false);
    }
  };

  const restore = async (versionId: string) => {
    if (!window.confirm(t("restoreConfirm"))) return;
    const res = await fetch(`/api/transactions/versions/${versionId}/restore`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? tCommon("actionError"));
      return;
    }
    toast.success(t("restored"));
    setPreview(null);
    await load();
  };

  return (
    <div className="space-y-6">
      <ResourceManager<TransactionTemplate>
        listKey="templates"
        rowKey="template"
        endpoint="/api/transactions/templates"
        canManage={canManage}
        fields={[
          { key: "name", label: tCommon("name"), type: "text", required: true },
          { key: "description", label: tCommon("description"), type: "text" },
          { key: "bank_id", label: tCommon("bank"), type: "bank", hint: t("bankHint") },
          { key: "movement_type", label: t("movementType"), type: "select", required: true, defaultValue: "TRANSFERENCIA_RECIBIDA",
            options: [
              "TRANSFERENCIA_RECIBIDA", "CONSIGNACION_RECIBIDA", "TRANSFERENCIA_INTERBANCARIA_RECIBIDA",
              "ABONO_RECIBIDO", "OTRO_INGRESO", "REVERSO", "NO_IDENTIFICADO",
            ].map((v) => ({ value: v, label: tMov(v) })) },
          { key: "required_fields", label: t("requiredFields"), type: "select", wide: true, hint: t("requiredFieldsHint"),
            options: ["AMOUNT", "DATE", "TIME", "REFERENCE", "PAYER_NAME"].map((v) => ({ value: v, label: v })) },
          { key: "status", label: tCommon("status"), type: "select", defaultValue: "DRAFT",
            options: [
              { value: "DRAFT", label: t("statusDraft") },
              { value: "ACTIVE", label: t("statusActive") },
              { value: "DISABLED", label: t("statusDisabled") },
            ] },
          { key: "priority", label: tCommon("priority"), type: "number", defaultValue: 100 },
        ]}
        transformSubmit={(draft) => ({
          ...draft,
          required_fields: Array.isArray(draft.required_fields) ? draft.required_fields : draft.required_fields ? [draft.required_fields] : [],
          priority: Number(draft.priority ?? 100),
        })}
        columns={[
          { key: "name", label: tCommon("name"), render: (r) => (
            <div>
              <p className="font-medium text-foreground">{r.name}</p>
              <p className="text-xs text-muted-foreground">{tMov(r.movement_type)} · v{r.version}</p>
            </div>
          ) },
          { key: "status", label: tCommon("status"), render: (r) => (
            <StatusBadge tone={r.status === "ACTIVE" ? "green" : r.status === "DRAFT" ? "amber" : "gray"}>
              {r.status === "ACTIVE" ? t("statusActive") : r.status === "DRAFT" ? t("statusDraft") : t("statusDisabled")}
            </StatusBadge>
          ) },
          { key: "required", label: t("requiredFields"), render: (r) => (
            <span className="text-xs text-muted-foreground">{(r.required_fields ?? []).join(", ") || "—"}</span>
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
        headerActions={
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
            {loading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
            {tCommon("refresh")}
          </Button>
        }
        extraRowActions={(row) => (
          <>
            <Button variant="ghost" size="icon-sm" title={t("preview")} onClick={() => openVersions(row)}>
              <CheckCircle2 className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              title={t("publishAction")}
              onClick={() => publish(row)}
              disabled={busy === row.id || row.status === "ACTIVE"}
            >
              <Send className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" title={t("duplicate")} onClick={() => duplicate(row)} disabled={busy === row.id}>
              <Copy className="h-4 w-4" />
            </Button>
          </>
        )}
      />

      {/* Versions / PREVIEW */}
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("versionsTitle", { name: preview?.name ?? "" })}</DialogTitle>
          </DialogHeader>
          {versionsLoading ? (
            <Loading />
          ) : !versions || versions.length === 0 ? (
            <EmptyState text={t("noVersions")} />
          ) : (
            <ul className="max-h-[min(55vh,calc(100dvh-14rem))] space-y-2 overflow-y-auto">
              {versions.map((v) => (
                <li key={v.id} className="flex items-center justify-between gap-2 rounded-lg border border-border p-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      v{v.version} · {new Date(v.published_at).toLocaleString()}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{v.change_summary ?? "—"}</p>
                  </div>
                  {canManage ? (
                    <Button variant="outline" size="sm" onClick={() => restore(v.id)}>
                      <RotateCcw className="mr-1 h-3.5 w-3.5" />
                      {t("restore")}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreview(null)}>
              {tCommon("close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
