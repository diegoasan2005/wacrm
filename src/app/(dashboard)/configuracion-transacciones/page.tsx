"use client";

// ============================================================
// Configuración de transacciones — independent top-level option
// (spec §4/§13). NOT a section of the general settings: it has its
// own route, icon, visibility key and permission. Internal sections
// live on `?tab=` (deep-linkable), mirroring the settings page
// pattern with the project's fail-closed loading.
// ============================================================

import { Suspense, useMemo, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { cn } from "@/lib/utils";
import { GeneralSettings } from "@/components/transactions/general-settings";
import { MicrosoftIntegration } from "@/components/transactions/microsoft-integration";
import { MailConnections } from "@/components/transactions/mail-connections";
import { BankAccountsSection } from "@/components/transactions/bank-accounts-section";
import { TemplatesManager } from "@/components/transactions/templates-manager";
import { Simulator } from "@/components/transactions/simulator";
import { HistoryAudit } from "@/components/transactions/history-audit";
import { ResourceManager } from "@/components/transactions/resource-manager";
import { Loading, StatusBadge, TxPanelHead } from "@/components/transactions/ui-bits";
import type {
  TransactionBank,
  TransactionBankAccount,
  TransactionEmailConnection,
  TransactionExclusion,
  TransactionExtractionRule,
  TransactionFilterGroup,
  TransactionFilterRule,
  TransactionSender,
} from "@/types/transactions";
import { looksCatastrophic } from "@/lib/transactions/engine/primitives";

const SECTION_IDS = [
  "general",
  "microsoft",
  "bancos",
  "cuentas",
  "correos",
  "remitentes",
  "reglas",
  "regex",
  "exclusiones",
  "plantillas",
  "sincronizacion",
  "simulador",
  "historial",
] as const;

type SectionId = (typeof SECTION_IDS)[number];

export default function TransactionsConfigPage() {
  return (
    <Suspense fallback={null}>
      <TransactionsConfigPageInner />
    </Suspense>
  );
}

function TransactionsConfigPageInner() {
  const t = useTranslations("TxConfig");
  const tCommon = useTranslations("Tx.common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const { accountStatus } = useAuth();
  const canView = useCan("manage-transactions");

  const raw = searchParams.get("tab");
  const section: SectionId =
    raw && (SECTION_IDS as readonly string[]).includes(raw) ? (raw as SectionId) : "general";

  const go = (next: SectionId) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", next);
    router.replace(`/configuracion-transacciones?${params.toString()}`, { scroll: false });
  };

  const ready = accountStatus === "ready";
  if (ready && !canView) {
    return (
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{t("pageTitle")}</h1>
        <p className="mt-4 text-sm text-muted-foreground">{t("noAccess")}</p>
      </div>
    );
  }

  const labels: Record<SectionId, string> = {
    general: t("tabs.general"),
    microsoft: t("tabs.microsoft"),
    bancos: t("tabs.bancos"),
    cuentas: t("tabs.cuentas"),
    correos: t("tabs.correos"),
    remitentes: t("tabs.remitentes"),
    reglas: t("tabs.reglas"),
    regex: t("tabs.regex"),
    exclusiones: t("tabs.exclusiones"),
    plantillas: t("tabs.plantillas"),
    sincronizacion: t("tabs.sincronizacion"),
    simulador: t("tabs.simulador"),
    historial: t("tabs.historial"),
  };

  const panel: Record<SectionId, ReactNode> = {
    general: <GeneralSettings />,
    microsoft: <MicrosoftIntegration />,
    bancos: <BanksSection />,
    cuentas: <BankAccountsSection />,
    correos: <MailConnections />,
    remitentes: <SendersSection />,
    reglas: <RulesSection />,
    regex: <RegexSection />,
    exclusiones: <ExclusionsSection />,
    plantillas: <TemplatesManager />,
    sincronizacion: <SyncSection />,
    simulador: <Simulator />,
    historial: <HistoryAudit />,
  };

  return (
    <div>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{t("pageTitle")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("pageDesc")}</p>
      </div>

      {!ready ? (
        <Loading />
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-[236px_minmax(0,1fr)] lg:items-start">
          <nav className="flex gap-1 overflow-x-auto lg:flex-col" aria-label={t("pageTitle")}>
            {SECTION_IDS.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => go(id)}
                className={cn(
                  "whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors",
                  id === section
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {labels[id]}
              </button>
            ))}
          </nav>
          <div className="min-w-0">{panel[section]}</div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// Thin section wrappers (descriptors over ResourceManager)
// ------------------------------------------------------------

function BanksSection() {
  const t = useTranslations("TxConfig.banks");
  const tCommon = useTranslations("Tx.common");
  return (
    <ResourceManager<TransactionBank>
      listKey="banks"
      rowKey="bank"
      endpoint="/api/transactions/banks"
      canManage
      fields={[
        { key: "name", label: tCommon("name"), type: "text", required: true },
        { key: "code", label: t("code"), type: "text" },
        { key: "short_name", label: t("shortName"), type: "text" },
        { key: "country", label: t("country"), type: "text", defaultValue: "CO" },
        { key: "currency", label: tCommon("currency"), type: "text", defaultValue: "COP" },
        { key: "website", label: t("website"), type: "text" },
        { key: "color", label: t("color"), type: "text", placeholder: "#FFD100" },
        { key: "is_active", label: tCommon("active"), type: "switch", defaultValue: true },
        { key: "description", label: tCommon("description"), type: "textarea", wide: true },
      ]}
      columns={[
        { key: "name", label: tCommon("name"), render: (r) => (
          <div className="flex items-center gap-2">
            {r.color ? <span className="h-3 w-3 rounded-full" style={{ background: r.color }} /> : null}
            <span className="font-medium text-foreground">{r.name}</span>
          </div>
        ) },
        { key: "code", label: t("code"), render: (r) => <span className="font-mono text-xs">{r.code || "—"}</span> },
        { key: "currency", label: tCommon("currency") },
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
    />
  );
}

function SendersSection() {
  const t = useTranslations("TxConfig.senders");
  const tCommon = useTranslations("Tx.common");
  return (
    <ResourceManager<TransactionSender>
      listKey="senders"
      rowKey="sender"
      endpoint="/api/transactions/senders"
      canManage
      fields={[
        { key: "name", label: tCommon("name"), type: "text", required: true },
        { key: "match_type", label: t("matchType"), type: "select", defaultValue: "EXACT_EMAIL", required: true,
          options: [
            { value: "EXACT_EMAIL", label: t("matchExact") },
            { value: "DOMAIN", label: t("matchDomain") },
            { value: "SUBDOMAIN", label: t("matchSubdomain") },
            { value: "PATTERN", label: t("matchPattern") },
          ] },
        { key: "email_address", label: t("email"), type: "text", placeholder: "notificaciones@bancolombia.com.co" },
        { key: "domain", label: t("domain"), type: "text", placeholder: "bancolombia.com.co" },
        { key: "pattern", label: t("pattern"), type: "textarea", wide: true, hint: t("patternHint") },
        { key: "allow_subdomains", label: t("allowSubdomains"), type: "switch" },
        { key: "bank_id", label: tCommon("bank"), type: "bank" },
        { key: "priority", label: tCommon("priority"), type: "number", defaultValue: 100 },
        { key: "is_active", label: tCommon("active"), type: "switch", defaultValue: true },
        { key: "description", label: tCommon("description"), type: "textarea", wide: true },
      ]}
      columns={[
        { key: "name", label: tCommon("name"), render: (r) => (
          <div>
            <p className="font-medium text-foreground">{r.name}</p>
            <p className="font-mono text-xs text-muted-foreground">
              {r.email_address ?? r.domain ?? r.pattern ?? "—"}
            </p>
          </div>
        ) },
        { key: "match_type", label: t("matchType"), render: (r) => t(`match_${r.match_type}`) },
        { key: "priority", label: tCommon("priority") },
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
    />
  );
}

function RulesSection() {
  const t = useTranslations("TxConfig.rules");
  const tCommon = useTranslations("Tx.common");
  return (
    <div className="space-y-8">
      <ResourceManager<TransactionFilterGroup>
        listKey="filterGroups"
        rowKey="filterGroup"
        endpoint="/api/transactions/filter-groups"
        canManage
        fields={[
          { key: "name", label: tCommon("name"), type: "text", required: true },
          { key: "logic", label: t("logic"), type: "select", defaultValue: "AND", required: true,
            options: [
              { value: "AND", label: "AND (todas)" },
              { value: "OR", label: "OR (cualquiera)" },
            ] },
          { key: "template_id", label: t("template"), type: "template" },
          { key: "priority", label: tCommon("priority"), type: "number", defaultValue: 100 },
          { key: "is_active", label: tCommon("active"), type: "switch", defaultValue: true },
        ]}
        columns={[
          { key: "name", label: tCommon("name"), render: (r) => <span className="font-medium text-foreground">{r.name}</span> },
          { key: "logic", label: t("logic"), render: (r) => (
            <span className="font-mono text-xs">{r.logic}</span>
          ) },
          { key: "priority", label: tCommon("priority") },
        ]}
        labels={{
          title: t("groupsTitle"),
          description: t("groupsDesc"),
          newItem: t("newGroup"),
          editItem: t("editGroup"),
          empty: t("groupsEmpty"),
          deleteConfirm: t("deleteConfirm"),
          save: tCommon("save"),
          cancel: tCommon("cancel"),
        }}
      />
      <ResourceManager<TransactionFilterRule>
        listKey="filterRules"
        rowKey="filterRule"
        endpoint="/api/transactions/filter-rules"
        canManage
        fields={[
          { key: "name", label: tCommon("name"), type: "text", required: true },
          { key: "rule_type", label: t("ruleType"), type: "select", defaultValue: "INCLUSION", required: true,
            options: ["INCLUSION", "EXCLUSION", "CLASSIFICATION", "BANK_ID", "ACCOUNT_ID", "TEMPLATE_ID"].map((v) => ({ value: v, label: v })) },
          { key: "field", label: t("field"), type: "select", defaultValue: "SUBJECT", required: true,
            options: [
              { value: "SENDER", label: t("fieldSender") },
              { value: "SENDER_DOMAIN", label: t("fieldSenderDomain") },
              { value: "RECIPIENT", label: t("fieldRecipient") },
              { value: "SUBJECT", label: t("fieldSubject") },
              { value: "BODY", label: t("fieldBody") },
              { value: "NORMALIZED_TEXT", label: t("fieldNormalized") },
            ] },
          { key: "operator", label: t("operator"), type: "select", defaultValue: "CONTAINS", required: true,
            options: ["CONTAINS", "NOT_CONTAINS", "EQUALS", "NOT_EQUALS", "STARTS_WITH", "ENDS_WITH", "REGEX", "NOT_REGEX"].map((v) => ({ value: v, label: v })) },
          { key: "value", label: t("value"), type: "textarea", required: true, wide: true, hint: t("valueHint") },
          { key: "group_id", label: t("group"), type: "select",
            options: [], hint: t("groupHint") },
          { key: "template_id", label: t("template"), type: "template" },
          { key: "bank_id", label: tCommon("bank"), type: "bank" },
          { key: "case_sensitive", label: t("caseSensitive"), type: "switch" },
          { key: "ignore_accents", label: t("ignoreAccents"), type: "switch", defaultValue: true },
          { key: "priority", label: tCommon("priority"), type: "number", defaultValue: 100 },
          { key: "is_active", label: tCommon("active"), type: "switch", defaultValue: true },
        ]}
        columns={[
          { key: "name", label: tCommon("name"), render: (r) => (
            <div>
              <p className="font-medium text-foreground">{r.name}</p>
              <p className="max-w-xs truncate font-mono text-xs text-muted-foreground">{r.value}</p>
            </div>
          ) },
          { key: "cond", label: t("condition"), render: (r) => (
            <span className="font-mono text-xs">
              {r.field} {r.operator}
            </span>
          ) },
          { key: "rule_type", label: t("ruleType"), render: (r) => <span className="text-xs">{r.rule_type}</span> },
        ]}
        labels={{
          title: t("rulesTitle"),
          description: t("rulesDesc"),
          newItem: t("newRule"),
          editItem: t("editRule"),
          empty: t("rulesEmpty"),
          deleteConfirm: t("deleteConfirm"),
          save: tCommon("save"),
          cancel: tCommon("cancel"),
        }}
      />
    </div>
  );
}

function RegexSection() {
  const t = useTranslations("TxConfig.regex");
  const tCommon = useTranslations("Tx.common");
  const [testOpen, setTestOpen] = useState(false);
  return (
    <div className="space-y-4">
      <ResourceManager<TransactionExtractionRule>
        listKey="regexRules"
        rowKey="regexRule"
        endpoint="/api/transactions/regex-rules"
        canManage
        fields={[
          { key: "name", label: tCommon("name"), type: "text", required: true },
          { key: "target_field", label: t("target"), type: "select", defaultValue: "AMOUNT", required: true,
            options: ["AMOUNT", "CURRENCY", "DATE", "TIME", "MOVEMENT_TYPE", "DEST_ACCOUNT", "LAST_DIGITS", "PAYER_NAME", "PAYER_DOCUMENT", "ORIGIN_BANK", "ORIGIN_ACCOUNT", "REFERENCE", "RECEIPT_NUMBER", "AUTH_NUMBER", "DESCRIPTION"].map((v) => ({ value: v, label: v })) },
          { key: "pattern", label: t("pattern"), type: "textarea", required: true, wide: true, hint: t("patternHint") },
          { key: "source_field", label: t("source"), type: "select", defaultValue: "BODY",
            options: [
              { value: "SUBJECT", label: t("fieldSubject") },
              { value: "BODY", label: t("fieldBody") },
              { value: "NORMALIZED_TEXT", label: t("fieldNormalized") },
            ] },
          { key: "capture_group", label: t("captureGroup"), type: "number", defaultValue: 1 },
          { key: "data_type", label: t("dataType"), type: "select", defaultValue: "AMOUNT",
            options: ["TEXT", "AMOUNT", "DATE", "TIME"].map((v) => ({ value: v, label: v })) },
          { key: "expected_format", label: t("format"), type: "select", defaultValue: "COP_ES",
            options: [
              { value: "COP_ES", label: "COP $1.250.000,00" },
              { value: "COP_EN", label: "COP $500,000.00" },
              { value: "PLAIN", label: "500000" },
            ] },
          { key: "transformation", label: t("transformation"), type: "select", defaultValue: "NONE",
            options: ["NONE", "TRIM", "NORMALIZE_SPACES", "UPPER", "LOWER", "DIGITS_ONLY", "LAST_DIGITS", "CURRENCY_CO", "CURRENCY_INT", "DATE_CONVERT", "TIME_CONVERT", "NORMALIZE_REFERENCE", "STRIP_INVALID"].map((v) => ({ value: v, label: v })) },
          { key: "template_id", label: t("template"), type: "template" },
          { key: "bank_id", label: tCommon("bank"), type: "bank" },
          { key: "is_required", label: t("required"), type: "switch" },
          { key: "priority", label: tCommon("priority"), type: "number", defaultValue: 100 },
          { key: "is_active", label: tCommon("active"), type: "switch", defaultValue: false, hint: t("activeHint") },
          { key: "description", label: tCommon("description"), type: "textarea", wide: true },
        ]}
        columns={[
          { key: "name", label: tCommon("name"), render: (r) => (
            <div>
              <p className="font-medium text-foreground">{r.name}</p>
              <p className="font-mono text-xs text-muted-foreground">→ {r.target_field}</p>
            </div>
          ) },
          { key: "pattern", label: t("pattern"), render: (r) => (
            <span className="block max-w-sm truncate font-mono text-xs text-muted-foreground">{r.pattern}</span>
          ) },
          { key: "active", label: tCommon("status"), render: (r) => (
            <StatusBadge tone={r.is_active ? "green" : "amber"}>{r.is_active ? tCommon("active") : t("inactiveBadge")}</StatusBadge>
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
          <Button variant="outline" onClick={() => setTestOpen(true)}>
            <Play className="mr-1 h-4 w-4" />
            {t("testOne")}
          </Button>
        }
      />
      <RegexTester open={testOpen} onOpenChange={setTestOpen} />
    </div>
  );
}

function RegexTester({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations("TxConfig.regex");
  const [pattern, setPattern] = useState("");
  const [text, setText] = useState("");
  const [result, setResult] = useState<{ ok: boolean; matched?: boolean; capture?: string | null; transformed?: string | null; error?: string } | null>(null);
  const [running, setRunning] = useState(false);

  const run = async () => {
    if (!pattern || !text) return;
    if (looksCatastrophic(pattern)) {
      setResult({ ok: false, error: "Patrón potencialmente catastráfico (ReDoS)" });
      return;
    }
    setRunning(true);
    try {
      const res = await fetch("/api/transactions/regex-rules/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pattern, text, transformation: "NONE" }),
      });
      setResult(await res.json());
    } finally {
      setRunning(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("testTitle")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Input className="bg-muted font-mono" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="(?:valor recibido|recibiste)\s*:?\s*\$?\s*([\d.,]+)" />
          <Textarea className="min-h-24 bg-muted font-mono" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("testTextPlaceholder")} />
          {result ? (
            <div className="rounded-lg border border-border bg-muted/50 p-2.5 text-sm">
              {result.ok ? (
                <p>
                  {result.matched ? (
                    <>
                      <span className="font-medium text-emerald-600 dark:text-emerald-400">Coincide</span>
                      {result.capture !== null ? ` → captura: ${result.transformed ?? result.capture}` : ""}
                    </>
                  ) : (
                    <span className="text-muted-foreground">Sin coincidencia</span>
                  )}
                </p>
              ) : (
                <p className="text-red-500">{result.error}</p>
              )}
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cerrar</Button>
          <Button onClick={run} disabled={running || !pattern || !text}>
            {running && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            Probar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExclusionsSection() {
  const t = useTranslations("TxConfig.exclusions");
  const tCommon = useTranslations("Tx.common");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  // reload signal for the embedded manager
  const [bulkDone, setBulkDone] = useState(0);
  const memoKey = useMemo(() => `exclusions-${bulkDone}`, [bulkDone]);

  const bulkImport = async () => {
    setBulkBusy(true);
    try {
      const res = await fetch("/api/transactions/exclusions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bulk: bulkText }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      toast.success(t("bulkCreated", { count: data.created }));
      setBulkOpen(false);
      setBulkText("");
      setBulkDone((n) => n + 1);
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <ResourceManager<TransactionExclusion>
        key={memoKey}
        listKey="exclusions"
        rowKey="exclusion"
        endpoint="/api/transactions/exclusions"
        canManage
        fields={[
          { key: "name", label: tCommon("name"), type: "text", required: true },
          { key: "exclusion_type", label: t("type"), type: "select", defaultValue: "EMAIL", required: true,
            options: ["EMAIL", "DOMAIN", "SUBDOMAIN", "SENDER_PATTERN", "RECIPIENT", "SUBJECT", "KEYWORD", "CONTENT_REGEX"].map((v) => ({ value: v, label: v })) },
          { key: "field", label: t("field"), type: "select", defaultValue: "SENDER", required: true,
            options: [
              { value: "SENDER", label: t("fieldSender") },
              { value: "SENDER_DOMAIN", label: t("fieldSenderDomain") },
              { value: "RECIPIENT", label: t("fieldRecipient") },
              { value: "SUBJECT", label: t("fieldSubject") },
              { value: "BODY", label: t("fieldBody") },
              { value: "NORMALIZED_TEXT", label: t("fieldNormalized") },
            ] },
          { key: "operator", label: t("operator"), type: "select", defaultValue: "EQUALS", required: true,
            options: ["EQUALS", "CONTAINS", "STARTS_WITH", "ENDS_WITH", "REGEX", "DOMAIN_MATCH"].map((v) => ({ value: v, label: v })) },
          { key: "value", label: t("value"), type: "textarea", required: true, wide: true, hint: t("valueHint") },
          { key: "scope", label: t("scope"), type: "select", defaultValue: "GENERAL",
            options: [
              { value: "GENERAL", label: t("scopeGeneral") },
              { value: "BANK", label: t("scopeBank") },
              { value: "EMAIL", label: t("scopeEmail") },
              { value: "TEMPLATE", label: t("scopeTemplate") },
            ] },
          { key: "bank_id", label: tCommon("bank"), type: "bank" },
          { key: "email_connection_id", label: t("connection"), type: "connection" },
          { key: "priority", label: tCommon("priority"), type: "number", defaultValue: 0 },
          { key: "is_active", label: tCommon("active"), type: "switch", defaultValue: true },
        ]}
        columns={[
          { key: "name", label: tCommon("name"), render: (r) => (
            <div>
              <p className="font-medium text-foreground">{r.name}</p>
              <p className="font-mono text-xs text-muted-foreground">{r.field} {r.operator}</p>
            </div>
          ) },
          { key: "value", label: t("value"), render: (r) => (
            <span className="block max-w-xs truncate font-mono text-xs">{r.value}</span>
          ) },
          { key: "scope", label: t("scope"), render: (r) => <span className="text-xs">{r.scope}</span> },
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
          <Button variant="outline" onClick={() => setBulkOpen(true)}>
            {t("bulk")}
          </Button>
        }
      />

      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("bulk")}</DialogTitle>
          </DialogHeader>
          <Textarea
            className="min-h-40 bg-muted font-mono"
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={"notificaciones@empresa.example\nsoporte@empresa.example\nempresa.example"}
          />
          <p className="text-xs text-muted-foreground">{t("bulkHint")}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkOpen(false)}>{tCommon("cancel")}</Button>
            <Button onClick={bulkImport} disabled={bulkBusy || !bulkText.trim()}>
              {bulkBusy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              {t("bulkImport")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SyncSection() {
  const t = useTranslations("TxConfig.sync");
  const tCommon = useTranslations("Tx.common");
  const [running, setRunning] = useState(false);

  const syncAll = async () => {
    setRunning(true);
    try {
      const res = await fetch("/api/transactions/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      const okCount = (data.results as Array<{ ok: boolean }>).filter((r) => r.ok).length;
      toast.success(t("syncAllDone", { ok: okCount, total: (data.results as unknown[]).length }));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div>
      <TxPanelHead
        title={t("title")}
        description={t("description")}
        action={
          <Button onClick={syncAll} disabled={running}>
            {running ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Play className="mr-1 h-4 w-4" />}
            {t("syncAll")}
          </Button>
        }
      />
      <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
        <p>{t("autoNote")}</p>
        <p className="mt-1.5 font-mono text-xs">GET /api/transactions/cron · header x-cron-secret</p>
      </div>
    </div>
  );
}
