"use client";

// Historial y auditoría (spec §54, §88): ejecuciones de sync,
// mensajes procesados y registro de auditoría, en tres pestañas.
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState, Loading, StatusBadge, TxPanelHead } from "./ui-bits";
import type { TransactionAuditEntry, TransactionMessage, TransactionSyncRun } from "@/types/transactions";

const RUN_TONES: Record<string, "green" | "amber" | "red" | "gray"> = {
  SUCCESS: "green",
  PARTIAL: "amber",
  ERROR: "red",
  RUNNING: "gray",
};

const RESULT_TONES: Record<string, "green" | "amber" | "red" | "gray"> = {
  PROCESSED: "green",
  REVIEW_REQUIRED: "amber",
  IGNORED: "gray",
  EXCLUDED: "red",
  DUPLICATE: "gray",
  ERROR: "red",
  PENDING: "gray",
};

export function HistoryAudit() {
  const t = useTranslations("TxConfig.history");
  const tFields = useTranslations("TxConfig.simulator.fields");
  const tResults = useTranslations("TxConfig.history.results");
  const tRunStatus = useTranslations("TxConfig.history.runStatus");
  const tReasons = useTranslations("TxConfig.history.reasons");
  const [runs, setRuns] = useState<TransactionSyncRun[]>([]);
  const [messages, setMessages] = useState<TransactionMessage[]>([]);
  const [audit, setAudit] = useState<TransactionAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [runsRes, messagesRes, auditRes] = await Promise.all([
        fetch("/api/transactions/sync-runs", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
        fetch("/api/transactions/messages", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
        fetch("/api/transactions/audit", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
      ]);
      setRuns((runsRes.runs as TransactionSyncRun[]) ?? []);
      setMessages((messagesRes.messages as TransactionMessage[]) ?? []);
      setAudit((auditRes.audit as TransactionAuditEntry[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <TxPanelHead
        title={t("title")}
        description={t("description")}
      />
      {loading ? (
        <Loading />
      ) : (
        <Tabs defaultValue="runs">
          <TabsList>
            <TabsTrigger value="runs">{t("runs")}</TabsTrigger>
            <TabsTrigger value="messages">{t("messages")}</TabsTrigger>
            <TabsTrigger value="audit">{t("audit")}</TabsTrigger>
          </TabsList>

          <TabsContent value="runs">
            {runs.length === 0 ? (
              <EmptyState text={t("runsEmpty")} />
            ) : (
              <ul className="space-y-2">
                {runs.map((r) => (
                  <li key={r.id} className="rounded-lg border border-border bg-card p-3">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <StatusBadge tone={RUN_TONES[r.status] ?? "gray"}>{tRunStatus.has(r.status) ? tRunStatus(r.status) : r.status}</StatusBadge>
                      <span className="font-medium">{(r.connection as { email?: string } | null)?.email ?? "—"}</span>
                      <span className="text-xs text-muted-foreground">
                        {r.run_type} · {new Date(r.started_at).toLocaleString()}
                        {r.duration_ms !== null ? ` · ${(r.duration_ms / 1000).toFixed(1)}s` : ""}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      {t("runStats", {
                        consulted: r.messages_consulted,
                        candidates: r.candidates,
                        created: r.movements_created,
                        dupes: r.duplicates_confirmed,
                        review: r.review_required,
                        errors: r.errors,
                      })}
                    </p>
                    {r.result_description ? (
                      <p className="mt-1 text-xs text-red-500">{r.result_description}</p>
                    ) : null}
                    {r.error_detail && r.error_detail.length > 0 ? (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs text-muted-foreground">{t("errorDetail")}</summary>
                        <ul className="mt-1 space-y-0.5">
                          {r.error_detail.map((e, i) => (
                            <li key={i} className="text-xs text-red-500">
                              {e.message}: {e.error}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>

          <TabsContent value="messages">
            {messages.length === 0 ? (
              <EmptyState text={t("messagesEmpty")} />
            ) : (
              <ul className="space-y-2">
                {messages.map((m) => (
                  <li key={m.id} className="rounded-lg border border-border bg-card p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={RESULT_TONES[m.result] ?? "gray"}>{tResults.has(m.result) ? tResults(m.result) : m.result}</StatusBadge>
                      <span className="font-medium text-foreground">{m.subject ?? "(sin asunto)"}</span>
                      <span className="text-xs text-muted-foreground">{m.sender_email}</span>
                      <span className="ml-auto text-xs text-muted-foreground">
                        {(m.connection as { email?: string } | null)?.email} ·{" "}
                        {m.received_at ? new Date(m.received_at).toLocaleString() : "—"}
                      </span>
                    </div>
                    {m.reason ? (
                      <p className="mt-1 text-xs text-muted-foreground">{m.reason ? (tReasons.has(m.reason) ? tReasons(m.reason) : m.reason) : null}</p>
                    ) : null}
                    {m.extracted && Object.keys(m.extracted).length > 0 ? (
                      <p className="mt-1 font-mono text-xs text-muted-foreground">
                        {Object.entries(m.extracted)
                          .map(([k, v]) => `${tFields.has(k) ? tFields(k) : k}=${v}`)
                          .join(" · ")}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>

          <TabsContent value="audit">
            {audit.length === 0 ? (
              <EmptyState text={t("auditEmpty")} />
            ) : (
              <ul className="space-y-1.5">
                {audit.map((a) => (
                  <li key={a.id} className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
                    <span className="font-medium text-foreground">{a.action}</span>
                    <span className="text-muted-foreground"> · {a.entity}</span>
                    <span className="ml-auto float-right text-xs text-muted-foreground">
                      {new Date(a.created_at).toLocaleString()}
                      {a.notes ? ` · ${a.notes}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
