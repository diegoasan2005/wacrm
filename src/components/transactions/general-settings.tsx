"use client";

// Configuración general del módulo (spec §14): estado del
// procesamiento, políticas, límites y privacidad. Guardado en BD —
// sin redespliegues para cambiar parámetros operativos.
import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCan } from "@/hooks/use-can";
import { FormField, Loading, TxPanelHead } from "./ui-bits";
import type { TransactionSettings } from "@/types/transactions";

export function GeneralSettings() {
  const t = useTranslations("TxConfig.general");
  const tCommon = useTranslations("Tx.common");
  const canManage = useCan("manage-transactions");
  const [settings, setSettings] = useState<TransactionSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/transactions/settings", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setSettings(data.settings as TransactionSettings);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patch = (changes: Partial<TransactionSettings>) => {
    setSettings((s) => (s ? { ...s, ...changes } : s));
  };

  const save = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      const res = await fetch("/api/transactions/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("saveError"));
        return;
      }
      toast.success(tCommon("saved"));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Loading />;
  if (!settings) return null;

  return (
    <div>
      <TxPanelHead
        title={t("title")}
        description={t("description")}
        action={
          canManage ? (
            <Button onClick={save} disabled={saving}>
              {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              {tCommon("save")}
            </Button>
          ) : null
        }
      />

      <div className="space-y-4">
        <section className="rounded-lg border border-border bg-card p-4">
          <h3 className="mb-3 text-sm font-semibold">{t("processing")}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <SwitchRow
              label={t("processingEnabled")}
              hint={t("processingEnabledHint")}
              checked={settings.processing_enabled}
              onChange={(v) => patch({ processing_enabled: v })}
              disabled={!canManage}
            />
            <SwitchRow
              label={t("autoSync")}
              checked={settings.auto_sync_enabled}
              onChange={(v) => patch({ auto_sync_enabled: v })}
              disabled={!canManage}
            />
            <SwitchRow
              label={t("strictMode")}
              hint={t("strictModeHint")}
              checked={settings.strict_mode}
              onChange={(v) => patch({ strict_mode: v })}
              disabled={!canManage}
            />
            <SwitchRow
              label={t("trustFolder")}
              hint={t("trustFolderHint")}
              checked={settings.trust_folder_content}
              onChange={(v) => patch({ trust_folder_content: v })}
              disabled={!canManage}
            />
            <SwitchRow
              label={t("notifications")}
              checked={settings.notifications_enabled}
              onChange={(v) => patch({ notifications_enabled: v })}
              disabled={!canManage}
            />
          </div>
        </section>

        <section className="rounded-lg border border-border bg-card p-4">
          <h3 className="mb-3 text-sm font-semibold">{t("locale")}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t("timezone")}>
              <Input
                className="bg-muted"
                value={settings.timezone}
                onChange={(e) => patch({ timezone: e.target.value })}
                disabled={!canManage}
              />
            </FormField>
            <FormField label={t("currency")}>
              <Input
                className="bg-muted"
                value={settings.currency}
                onChange={(e) => patch({ currency: e.target.value.toUpperCase().slice(0, 3) })}
                disabled={!canManage}
              />
            </FormField>
            <FormField label={t("importFrom")} hint={t("importFromHint")}>
              <Input
                type="date"
                className="bg-muted"
                value={settings.import_from_date ?? ""}
                onChange={(e) => patch({ import_from_date: e.target.value || null })}
                disabled={!canManage}
              />
            </FormField>
          </div>
        </section>

        <section className="rounded-lg border border-border bg-card p-4">
          <h3 className="mb-3 text-sm font-semibold">{t("limits")}</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField label={t("maxMessages")}>
              <Input
                type="number"
                min={1}
                max={5000}
                className="bg-muted"
                value={settings.max_messages_per_run}
                onChange={(e) => patch({ max_messages_per_run: Number(e.target.value) })}
                disabled={!canManage}
              />
            </FormField>
            <FormField label={t("maxRetries")}>
              <Input
                type="number"
                min={0}
                max={20}
                className="bg-muted"
                value={settings.max_retries}
                onChange={(e) => patch({ max_retries: Number(e.target.value) })}
                disabled={!canManage}
              />
            </FormField>
            <FormField label={t("maxRunMinutes")}>
              <Input
                type="number"
                min={1}
                max={120}
                className="bg-muted"
                value={settings.max_run_minutes}
                onChange={(e) => patch({ max_run_minutes: Number(e.target.value) })}
                disabled={!canManage}
              />
            </FormField>
          </div>
        </section>

        <section className="rounded-lg border border-border bg-card p-4">
          <h3 className="mb-3 text-sm font-semibold">{t("policies")}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectRow
              label={t("duplicatePolicy")}
              value={settings.duplicate_policy}
              onChange={(v) => patch({ duplicate_policy: v as "REVIEW" | "SKIP" })}
              options={[
                { value: "REVIEW", label: t("policyReview") },
                { value: "SKIP", label: t("policySkip") },
              ]}
              disabled={!canManage}
            />
            <SelectRow
              label={t("unidentifiedPolicy")}
              value={settings.unidentified_policy}
              onChange={(v) => patch({ unidentified_policy: v as "REVIEW" | "IGNORE" })}
              options={[
                { value: "REVIEW", label: t("policyReview") },
                { value: "IGNORE", label: t("policyIgnore") },
              ]}
              disabled={!canManage}
            />
            <SelectRow
              label={t("incompletePolicy")}
              value={settings.incomplete_policy}
              onChange={(v) => patch({ incomplete_policy: v as "REVIEW" | "IGNORE" })}
              options={[
                { value: "REVIEW", label: t("policyReview") },
                { value: "IGNORE", label: t("policyIgnore") },
              ]}
              disabled={!canManage}
            />
            <SwitchRow
              label={t("storeCandidateContent")}
              hint={t("storeCandidateHint")}
              checked={settings.store_candidate_content}
              onChange={(v) => patch({ store_candidate_content: v })}
              disabled={!canManage}
            />
            <div className="text-xs text-muted-foreground sm:col-span-2">{t("excludedNeverStored")}</div>
          </div>
        </section>
      </div>
    </div>
  );
}

function SwitchRow({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{label}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  );
}

function SelectRow({
  label,
  value,
  onChange,
  options,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
  disabled?: boolean;
}) {
  return (
    <FormField label={label}>
      <Select items={options} value={value} onValueChange={(v) => onChange(v ?? "")}>
        <SelectTrigger className="w-full bg-muted" disabled={disabled}>
          {/* The resolved label — without children the trigger renders
              the raw value ("REVIEW"), not the localized option. */}
          <SelectValue>{options.find((o) => o.value === value)?.label ?? value}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormField>
  );
}
