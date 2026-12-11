"use client";

// ============================================================
// Integración Microsoft Graph (spec §15–§26). Owner-only for edits;
// admins can consult + test. Sections: app info / credentials /
// OAuth (read-only derived) / operations / status + actions.
// The Client Secret is write-only: stored value never comes back.
// ============================================================

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  PlayCircle,
  Power,
  PowerOff,
  RefreshCcw,
  Sparkles,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCan } from "@/hooks/use-can";
import { CopyButton, EmptyState, FormField, Loading, ReadOnlyField, StatusBadge, TxPanelHead } from "./ui-bits";
import type { TransactionIntegration, TransactionSettings } from "@/types/transactions";

interface Derived {
  authority: string;
  redirect_uri: string;
  graph_url: string;
  scopes: string[];
  has_secret: boolean;
  secret_days_left: number | null;
  effective_status: string;
  crypto_configured?: boolean;
}

interface TestCheck {
  key: string;
  ok: boolean;
  detail: string;
  level: "structural" | "credentials" | "mailbox";
}

interface IntegrationResponse {
  integration: TransactionIntegration | null;
  pending_configuration: boolean;
  derived: Derived;
  connections: Array<{ id: string; email: string; auth_status: string; folder_name: string | null; auto_sync: boolean }>;
  settings: TransactionSettings | null;
}

const STATUS_TONES: Record<string, "green" | "amber" | "red" | "gray" | "blue"> = {
  ACTIVE: "green",
  PENDING_VALIDATION: "amber",
  SECRET_EXPIRING: "amber",
  NOT_CONFIGURED: "gray",
  INVALID_CONFIGURATION: "red",
  SECRET_EXPIRED: "red",
  DISABLED: "gray",
  ERROR: "red",
};

export function MicrosoftIntegration({ onSeed }: { onSeed?: () => void }) {
  const t = useTranslations("TxConfig.microsoft");
  const tCommon = useTranslations("Tx.common");
  const isOwner = useCan("manage-integration");
  const [data, setData] = useState<IntegrationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [secretOpen, setSecretOpen] = useState(false);
  const [secretDraft, setSecretDraft] = useState({ client_secret: "", secret_id: "", secret_description: "", secret_expires_at: "" });
  const [checks, setChecks] = useState<TestCheck[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/transactions/integration", { cache: "no-store" });
      const json = (await res.json()) as IntegrationResponse;
      setData(json);
      if (json.integration) {
        setForm({
          name: json.integration.name,
          description: json.integration.description ?? "",
          client_id: json.integration.client_id,
          object_id: json.integration.object_id,
          directory_id: json.integration.directory_id,
          tenant_id: json.integration.tenant_id,
          secret_id: json.integration.secret_id ?? "",
          secret_description: json.integration.secret_description ?? "",
          secret_expires_at: json.integration.secret_expires_at ?? "",
          default_folder: json.integration.default_folder,
          sync_interval_minutes: String(json.integration.sync_interval_minutes),
        });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveForm = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/transactions/integration", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          sync_interval_minutes: Number(form.sync_interval_minutes || 5),
          // An empty secret field never overwrites the stored one.
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? tCommon("saveError"));
        return;
      }
      toast.success(tCommon("saved"));
      await load();
    } finally {
      setSaving(false);
    }
  };

  const action = async (name: string, extra?: Record<string, unknown>) => {
    setBusy(name);
    try {
      const res = await fetch("/api/transactions/integration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: name, ...extra }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? tCommon("actionError"));
        if (json.checks) setChecks(json.checks as TestCheck[]);
        return;
      }
      if (name === "test") {
        setChecks(json.checks as TestCheck[]);
        toast[json.all_ok ? "success" : "warning"](json.all_ok ? t("testOk") : t("testIncomplete"));
      } else {
        toast.success(tCommon("done"));
        if (name === "secret") setSecretOpen(false);
      }
      await load();
      onSeed?.();
    } finally {
      setBusy(null);
    }
  };

  const loadSeed = async () => {
    // "Cargar datos iniciales" — single endpoint: integration reference
    // values + Bancolombia bank (idempotent, per account).
    setBusy("seed");
    try {
      const res = await fetch("/api/transactions/seed", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      toast.success(tCommon("done"));
      await load();
      onSeed?.();
    } finally {
      setBusy(null);
    }
  };

  const loadRecommendedConfig = async () => {
    // "Cargar configuración de Bancolombia" (owner-approved): also
    // creates the authorized sender + base DRAFT template + extraction
    // rules. Validate in the Simulator before publishing.
    setBusy("seed-config");
    try {
      const res = await fetch("/api/transactions/seed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recommended: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      toast.success(t("loadConfigDone"));
      await load();
      onSeed?.();
    } finally {
      setBusy(null);
    }
  };

  if (loading) return <Loading />;

  const integration = data?.integration ?? null;
  const derived = data?.derived;

  return (
    <div className="space-y-6">
      <TxPanelHead
        title={t("title")}
        description={t("description")}
        stacked
        action={
          <>
            <Button variant="outline" onClick={loadSeed} disabled={!isOwner || busy === "seed"}>
              {busy === "seed" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCcw className="mr-1 h-4 w-4" />}
              {t("loadInitial")}
            </Button>
            <Button variant="outline" onClick={() => void loadRecommendedConfig()} disabled={!isOwner || busy === "seed-config"}>
              {busy === "seed-config" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}
              {t("loadConfig")}
            </Button>
            <Button variant="outline" onClick={() => void action("test")} disabled={busy === "test"}>
              {busy === "test" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <PlayCircle className="mr-1 h-4 w-4" />}
              {t("test")}
            </Button>
            {integration ? (
              isOwner ? (
                integration.is_active ? (
                  <Button variant="outline" onClick={() => void action("deactivate")} disabled={busy === "deactivate"}>
                    <PowerOff className="mr-1 h-4 w-4" />
                    {t("deactivate")}
                  </Button>
                ) : (
                  <Button onClick={() => void action("activate")} disabled={busy === "activate"}>
                    <Power className="mr-1 h-4 w-4" />
                    {t("activate")}
                  </Button>
                )
              ) : null
            ) : null}
          </>
        }
      />

      {!derived?.crypto_configured ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
          {t("cryptoMissing")}
        </div>
      ) : null}

      {!integration ? (
        <EmptyState text={t("notConfigured")} />
      ) : (
        <>
          {/* Status strip */}
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
            <StatusBadge tone={STATUS_TONES[derived?.effective_status ?? "NOT_CONFIGURED"] ?? "gray"}>
              {t(`status.${derived?.effective_status ?? "NOT_CONFIGURED"}`)}
            </StatusBadge>
            <span className="text-sm text-muted-foreground">
              {derived?.has_secret ? t("secretSet") : t("secretMissing")}
              {derived?.secret_days_left !== null && derived?.secret_days_left !== undefined
                ? ` · ${t("secretDays", { days: derived.secret_days_left })}`
                : ""}
            </span>
            {integration.last_validated_at ? (
              <span className="text-xs text-muted-foreground">
                {t("lastValidation")}: {new Date(integration.last_validated_at).toLocaleString()}
              </span>
            ) : null}
          </div>

          {checks ? (
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="mb-2 text-sm font-medium">{t("testResults")}</p>
              <ul className="space-y-1.5">
                {checks.map((c) => (
                  <li key={c.key} className="flex items-start gap-2 text-sm">
                    {c.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                    )}
                    <span className="text-muted-foreground">
                      <span className="font-medium text-foreground">[{c.level}] </span>
                      {c.detail}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* App information */}
          <section className="rounded-lg border border-border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold">{t("appInfo")}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t("fields.name")}>
                <Input
                  className="bg-muted"
                  value={form.name ?? ""}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  disabled={!isOwner}
                />
              </FormField>
              <FormField label={t("fields.description")}>
                <Input
                  className="bg-muted"
                  value={form.description ?? ""}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  disabled={!isOwner}
                />
              </FormField>
              <FormField label="Client ID">
                <Input
                  className="bg-muted font-mono"
                  value={form.client_id ?? ""}
                  onChange={(e) => setForm({ ...form, client_id: e.target.value })}
                  disabled={!isOwner}
                />
              </FormField>
              <FormField label="Object ID">
                <Input
                  className="bg-muted font-mono"
                  value={form.object_id ?? ""}
                  onChange={(e) => setForm({ ...form, object_id: e.target.value })}
                  disabled={!isOwner}
                />
              </FormField>
              <FormField label="Directory ID">
                <Input
                  className="bg-muted font-mono"
                  value={form.directory_id ?? ""}
                  onChange={(e) => setForm({ ...form, directory_id: e.target.value })}
                  disabled={!isOwner}
                />
              </FormField>
              <FormField label={t("fields.tenant")} hint={t("tenantHint")}>
                <Input
                  className="bg-muted font-mono"
                  value={form.tenant_id ?? ""}
                  onChange={(e) => setForm({ ...form, tenant_id: e.target.value })}
                  disabled={!isOwner}
                />
              </FormField>
            </div>
          </section>

          {/* Credentials */}
          <section className="rounded-lg border border-border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold">{t("credentials")}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <ReadOnlyField
                label={t("secretState")}
                value={derived?.has_secret ? t("secretConfigured") : t("secretNone")}
              />
              <ReadOnlyField
                label={t("secretExpires")}
                value={
                  derived?.secret_days_left !== null && derived?.secret_days_left !== undefined
                    ? `${integration.secret_expires_at} (${t("daysLeft", { days: derived.secret_days_left })})`
                    : integration.secret_expires_at || "—"
                }
              />
              <FormField label="Secret ID">
                <Input
                  className="bg-muted font-mono"
                  value={form.secret_id ?? ""}
                  onChange={(e) => setForm({ ...form, secret_id: e.target.value })}
                  disabled={!isOwner}
                />
              </FormField>
              <FormField label={t("fields.secretDescription")}>
                <Input
                  className="bg-muted"
                  value={form.secret_description ?? ""}
                  onChange={(e) => setForm({ ...form, secret_description: e.target.value })}
                  disabled={!isOwner}
                />
              </FormField>
            </div>
            {isOwner ? (
              <Button variant="outline" className="mt-3" onClick={() => setSecretOpen(true)}>
                <KeyRound className="mr-1 h-4 w-4" />
                {derived?.has_secret ? t("updateSecret") : t("enterSecret")}
              </Button>
            ) : null}
            <p className="mt-2 text-xs text-muted-foreground">{t("secretNote")}</p>
          </section>

          {/* OAuth — derived, read-only (spec §18–§21) */}
          <section className="rounded-lg border border-border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold">{t("oauth")}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <ReadOnlyField label="Microsoft Authority" value={derived?.authority ?? "—"} />
              <ReadOnlyField label={t("fields.tenant")} value={integration.tenant_id} />
              <div className="sm:col-span-2">
                <div className="flex items-end gap-2">
                  <div className="flex-1">
                    <ReadOnlyField label="URI de redirección" value={derived?.redirect_uri ?? "—"} hint={t("redirectHint")} />
                  </div>
                  <CopyButton text={derived?.redirect_uri ?? ""} label={tCommon("copy")} />
                </div>
              </div>
              <ReadOnlyField label="Microsoft Graph URL" value={derived?.graph_url ?? "—"} />
              <ReadOnlyField label="Scopes" value={derived?.scopes.join(" ") ?? "—"} />
            </div>
          </section>

          {/* Operations */}
          <section className="rounded-lg border border-border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold">{t("operations")}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t("fields.defaultFolder")} hint={t("folderHint")}>
                <Input
                  className="bg-muted font-mono"
                  value={form.default_folder ?? ""}
                  onChange={(e) => setForm({ ...form, default_folder: e.target.value })}
                  disabled={!isOwner}
                />
              </FormField>
              <FormField label={t("fields.interval")}>
                <Input
                  type="number"
                  min={1}
                  max={1440}
                  className="bg-muted"
                  value={form.sync_interval_minutes ?? "5"}
                  onChange={(e) => setForm({ ...form, sync_interval_minutes: e.target.value })}
                  disabled={!isOwner}
                />
              </FormField>
            </div>
            {isOwner ? (
              <Button className="mt-3" onClick={saveForm} disabled={saving}>
                {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                {tCommon("save")}
              </Button>
            ) : null}
          </section>

          {/* Related mailboxes */}
          <section className="rounded-lg border border-border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold">{t("mailboxes")}</h3>
            {(data?.connections ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noMailboxes")}</p>
            ) : (
              <ul className="space-y-1.5">
                {data?.connections.map((c) => (
                  <li key={c.id} className="flex items-center gap-2 text-sm">
                    <StatusBadge tone={c.auth_status === "AUTHORIZED" ? "green" : c.auth_status === "RECONNECT_REQUIRED" || c.auth_status === "ERROR" ? "red" : "gray"}>
                      {t(`auth.${c.auth_status}`)}
                    </StatusBadge>
                    <span>{c.email}</span>
                    {c.folder_name ? <span className="text-xs text-muted-foreground">· {c.folder_name}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {/* Secret dialog — write-only field */}
      <Dialog open={secretOpen} onOpenChange={setSecretOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("secretDialog.title")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <FormField label="Client Secret *" hint={t("secretDialog.hint")}>
              <Input
                type="password"
                autoComplete="off"
                className="bg-muted font-mono"
                value={secretDraft.client_secret}
                onChange={(e) => setSecretDraft({ ...secretDraft, client_secret: e.target.value })}
              />
            </FormField>
            <FormField label="Secret ID">
              <Input
                className="bg-muted font-mono"
                value={secretDraft.secret_id}
                onChange={(e) => setSecretDraft({ ...secretDraft, secret_id: e.target.value })}
              />
            </FormField>
            <FormField label={t("fields.secretDescription")}>
              <Input
                className="bg-muted"
                value={secretDraft.secret_description}
                onChange={(e) => setSecretDraft({ ...secretDraft, secret_description: e.target.value })}
              />
            </FormField>
            <FormField label={t("secretDialog.expiry")}>
              <Input
                type="date"
                className="bg-muted"
                value={secretDraft.secret_expires_at}
                onChange={(e) => setSecretDraft({ ...secretDraft, secret_expires_at: e.target.value })}
              />
            </FormField>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSecretOpen(false)}>
              {tCommon("cancel")}
            </Button>
            <Button onClick={() => void action("secret", secretDraft)} disabled={busy === "secret" || !secretDraft.client_secret}>
              {busy === "secret" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              {t("secretDialog.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
