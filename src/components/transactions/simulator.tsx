"use client";

// Simulador (spec §55): runs the real engine on manually entered
// data with a full trace — zero side effects (no movements, no
// notifications, no cursor changes, nothing persisted).
import { useState } from "react";
import { Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/hooks/use-can";
import { EmptyState, FormField, StatusBadge, TxPanelHead } from "./ui-bits";

interface SimulateResponse {
  outcome: string;
  reason: string | null;
  reason_label: string | null;
  reason_detail: string | null;
  extracted: Record<string, string>;
  movement: {
    movement_type: string;
    amount: string | null;
    currency: string;
    txn_date: string | null;
    txn_time: string | null;
    payer_name: string | null;
    reference: string | null;
    bank_account_id: string | null;
  } | null;
  warnings: string[];
  regex_errors: string[];
  trace: Array<{ step: string; ok: boolean; detail: string }>;
}

const OUTCOME_TONES: Record<string, "green" | "amber" | "red" | "gray"> = {
  PROCESSED: "green",
  REVIEW: "amber",
  IGNORED: "gray",
  NOT_CANDIDATE: "gray",
  EXCLUDED: "red",
  ERROR: "red",
};

export function Simulator() {
  const t = useTranslations("TxConfig.simulator");
  const tFields = useTranslations("TxConfig.simulator.fields");
  const tCommon = useTranslations("Tx.common");
  const canManage = useCan("manage-transactions");
  const [form, setForm] = useState({ from_email: "", to_email: "", subject: "", body_text: "" });
  const [result, setResult] = useState<SimulateResponse | null>(null);
  const [running, setRunning] = useState(false);

  const run = async () => {
    if (!form.from_email.trim() || !form.body_text.trim()) {
      toast.error(t("required"));
      return;
    }
    setRunning(true);
    try {
      const res = await fetch("/api/transactions/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await res.json().catch(() => ({}))) as SimulateResponse & { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      setResult(data);
    } finally {
      setRunning(false);
    }
  };

  if (!canManage) return <EmptyState text={t("noAccess")} />;

  return (
    <div>
      <TxPanelHead
        title={t("title")}
        description={t("description")}
        action={
          <Button onClick={run} disabled={running}>
            {running ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Play className="mr-1 h-4 w-4" />}
            {t("run")}
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={t("from")}>
          <Input
            className="bg-muted"
            value={form.from_email}
            onChange={(e) => setForm({ ...form, from_email: e.target.value })}
            placeholder="notificaciones@bancolombia.com.co"
          />
        </FormField>
        <FormField label={t("to")}>
          <Input
            className="bg-muted"
            value={form.to_email}
            onChange={(e) => setForm({ ...form, to_email: e.target.value })}
          />
        </FormField>
        <div className="sm:col-span-2">
          <FormField label={t("subject")}>
            <Input
              className="bg-muted"
              value={form.subject}
              onChange={(e) => setForm({ ...form, subject: e.target.value })}
            />
          </FormField>
        </div>
        <div className="sm:col-span-2">
          <FormField label={t("body")}>
            <Textarea
              className="min-h-40 bg-muted font-mono"
              value={form.body_text}
              onChange={(e) => setForm({ ...form, body_text: e.target.value })}
              placeholder={t("bodyPlaceholder")}
            />
          </FormField>
        </div>
      </div>

      {result ? (
        <div className="mt-5 space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3">
            <StatusBadge tone={OUTCOME_TONES[result.outcome] ?? "gray"}>{result.outcome}</StatusBadge>
            {result.reason_label ? (
              <span className="text-sm text-muted-foreground">{result.reason_label}</span>
            ) : null}
            {result.movement ? (
              <span className="ml-auto font-mono text-sm font-medium text-foreground">
                {result.movement.amount} {result.movement.currency} · {result.movement.movement_type}
                {result.movement.txn_date ? ` · ${result.movement.txn_date}` : ""}
                {result.movement.txn_time ? ` ${result.movement.txn_time}` : ""}
              </span>
            ) : null}
          </div>

          {Object.keys(result.extracted).length > 0 ? (
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="mb-2 text-sm font-medium">{t("extracted")}</p>
              <dl className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
                {Object.entries(result.extracted).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2 rounded px-1 py-0.5 odd:bg-muted/40">
                    <dt className="text-muted-foreground">{tFields.has(k) ? tFields(k) : k}</dt>
                    <dd className="truncate font-mono text-foreground">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}

          {result.warnings.length > 0 ? (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
              {result.warnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </div>
          ) : null}
          {result.regex_errors.length > 0 ? (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-300">
              {result.regex_errors.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </div>
          ) : null}

          {result.trace.length > 0 ? (
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="mb-2 text-sm font-medium">{t("trace")}</p>
              <ol className="space-y-1 text-sm">
                {result.trace.map((s, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className={s.ok ? "text-emerald-500" : "text-red-400"}>{s.ok ? "✓" : "✗"}</span>
                    <span className="text-muted-foreground">
                      <span className="font-medium text-foreground">{s.step}</span> — {s.detail}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
