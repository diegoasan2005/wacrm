"use client";

// ============================================================
// Cuentas de correo electrónico (spec §33–§37). Connect via
// Microsoft (delegated OAuth), pick the folder (duplicates →
// explicit choice; never auto-switch to Inbox), set per-connection
// frequency, sync now, disconnect. Bank-account relations are
// edited per account in the "Cuentas bancarias" tab.
// ============================================================

import { useCallback, useEffect, useState } from "react";
import {
  FolderTree,
  History,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  RefreshCcw,
  Trash2,
  Unlink,
} from "lucide-react";
import { toast } from "sonner";
import { useSearchParams } from "next/navigation";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCan } from "@/hooks/use-can";
import { EmptyState, FormField, Loading, StatusBadge, TxPanelHead } from "./ui-bits";
import type { TransactionEmailConnection } from "@/types/transactions";

const AUTH_TONES: Record<string, "green" | "red" | "gray" | "amber"> = {
  AUTHORIZED: "green",
  PENDING: "amber",
  NOT_AUTHORIZED: "gray",
  RECONNECT_REQUIRED: "red",
  ERROR: "red",
  DISCONNECTED: "gray",
};

export function MailConnections() {
  const t = useTranslations("TxConfig.mail");
  const tCommon = useTranslations("Tx.common");
  const canManage = useCan("manage-transactions");
  const searchParams = useSearchParams();

  const [connections, setConnections] = useState<TransactionEmailConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [newOpen, setNewOpen] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [folders, setFolders] = useState<Array<{ id: string; displayName: string; parentPath: string }>>([]);
  const [foldersLoading, setFoldersLoading] = useState(false);
  const [folderTarget, setFolderTarget] = useState<TransactionEmailConnection | null>(null);
  const [folderChoice, setFolderChoice] = useState<string>("");
  const [syncing, setSyncing] = useState<string | null>(null);
  const [busyRow, setBusyRow] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/transactions/connections", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setConnections((data.connections as TransactionEmailConnection[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Post-OAuth feedback from /api/microsoft/callback redirect.
  useEffect(() => {
    const auth = searchParams.get("auth");
    const reason = searchParams.get("reason");
    if (!auth) return;
    if (auth === "ok") toast.success(t("authOk"));
    else toast.error(t(`authError.${reason ?? "generic"}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const createConnection = async () => {
    const email = newEmail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      toast.error(t("invalidEmail"));
      return;
    }
    const res = await fetch("/api/transactions/connections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? tCommon("actionError"));
      return;
    }
    setNewOpen(false);
    setNewEmail("");
    toast.success(tCommon("done"));
    await load();
  };

  const authorize = async (conn: TransactionEmailConnection) => {
    setBusyRow(conn.id);
    try {
      const res = await fetch(`/api/transactions/connections/${conn.id}/authorize`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.authorize_url) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      // Top-level navigation to Microsoft, then back to the callback.
      window.location.href = data.authorize_url as string;
    } finally {
      setBusyRow(null);
    }
  };

  const openFolders = async (conn: TransactionEmailConnection) => {
    setFolderTarget(conn);
    setFoldersOpen(true);
    setFoldersLoading(true);
    setFolderChoice(conn.folder_id ?? "");
    try {
      const res = await fetch(`/api/transactions/connections/${conn.id}/folders`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        setFolders([]);
        return;
      }
      setFolders((data.folders as Array<{ id: string; displayName: string; parentPath: string }>) ?? []);
    } finally {
      setFoldersLoading(false);
    }
  };

  const saveFolder = async () => {
    if (!folderTarget || !folderChoice) return;
    const folder = folders.find((f) => f.id === folderChoice);
    const res = await fetch(`/api/transactions/connections/${folderTarget.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder_id: folderChoice, folder_name: folder?.displayName ?? "" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? tCommon("actionError"));
      return;
    }
    toast.success(tCommon("saved"));
    setFoldersOpen(false);
    await load();
  };

  const syncNow = async (conn: TransactionEmailConnection) => {
    setSyncing(conn.id);
    try {
      const res = await fetch(`/api/transactions/connections/${conn.id}/sync`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      toast.success(t("syncDone"));
      await load();
    } finally {
      setSyncing(null);
    }
  };

  const disconnect = async (conn: TransactionEmailConnection) => {
    if (!window.confirm(t("disconnectConfirm", { email: conn.email }))) return;
    setBusyRow(conn.id);
    try {
      const res = await fetch(`/api/transactions/connections/${conn.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      toast.success(t("disconnected", { email: conn.email }));
      await load();
    } finally {
      setBusyRow(null);
    }
  };

  const rereadFolder = async (conn: TransactionEmailConnection) => {
    // Reset the Delta cursor → the next sync re-enumerates the WHOLE
    // folder; already-registered messages skip as duplicates.
    if (!window.confirm(t("rereadConfirm", { email: conn.email }))) return;
    setBusyRow(conn.id);
    try {
      const reset = await fetch(`/api/transactions/connections/${conn.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset_cursor" }),
      });
      const resetData = await reset.json().catch(() => ({}));
      if (!reset.ok) {
        toast.error(resetData.error ?? tCommon("actionError"));
        return;
      }
      const syncRes = await fetch(`/api/transactions/connections/${conn.id}/sync`, { method: "POST" });
      const syncData = await syncRes.json().catch(() => ({}));
      if (!syncRes.ok) {
        toast.error(syncData.error ?? tCommon("actionError"));
        return;
      }
      toast.success(t("rereadDone", { email: conn.email }));
      await load();
    } finally {
      setBusyRow(null);
    }
  };

  const removeConnection = async (conn: TransactionEmailConnection) => {
    if (!window.confirm(t("deleteConfirm", { email: conn.email }))) return;
    setBusyRow(conn.id);
    try {
      const res = await fetch(`/api/transactions/connections/${conn.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? tCommon("actionError"));
        return;
      }
      await load();
    } finally {
      setBusyRow(null);
    }
  };

  const changeInterval = async (conn: TransactionEmailConnection, value: string) => {
    const res = await fetch(`/api/transactions/connections/${conn.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sync_interval_minutes: value === "inherit" ? null : Number(value) }),
    });
    if (!res.ok) {
      toast.error(tCommon("actionError"));
      return;
    }
    await load();
  };

  return (
    <div>
      <TxPanelHead
        title={t("title")}
        description={t("description")}
        action={
          canManage ? (
            <Button onClick={() => setNewOpen(true)}>
              <Plus className="mr-1 h-4 w-4" />
              {t("new")}
            </Button>
          ) : null
        }
      />

      {loading ? (
        <Loading />
      ) : connections.length === 0 ? (
        <EmptyState text={t("empty")} />
      ) : (
        <ul className="space-y-3">
          {connections.map((conn) => (
            <li key={conn.id} className="rounded-lg border border-border bg-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={AUTH_TONES[conn.auth_status] ?? "gray"}>
                  {t(`auth.${conn.auth_status}`)}
                </StatusBadge>
                <span className="text-sm font-medium text-foreground">{conn.email}</span>
                {conn.folder_name ? (
                  <span className="text-xs text-muted-foreground">· {conn.folder_name}</span>
                ) : (
                  <span className="text-xs text-amber-600 dark:text-amber-300">{t("noFolder")}</span>
                )}
                <span className="ml-auto text-xs text-muted-foreground">
                  {conn.last_success_sync_at
                    ? `${t("lastSync")}: ${new Date(conn.last_success_sync_at).toLocaleString()}`
                    : t("neverSynced")}
                </span>
              </div>

              {conn.last_error ? (
                <p className="mt-1.5 text-xs text-red-500">{conn.last_error}</p>
              ) : null}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {canManage ? (
                  <>
                    <Button variant="outline" size="sm" onClick={() => authorize(conn)} disabled={busyRow === conn.id}>
                      {busyRow === conn.id ? (
                        <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                      ) : (
                        <KeyRound className="mr-1 h-4 w-4" />
                      )}
                      {conn.auth_status === "AUTHORIZED" ? t("reconnect") : t("connect")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openFolders(conn)}
                      disabled={conn.auth_status !== "AUTHORIZED"}
                    >
                      <FolderTree className="mr-1 h-4 w-4" />
                      {t("pickFolder")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => syncNow(conn)}
                      disabled={syncing === conn.id || conn.auth_status !== "AUTHORIZED" || !conn.folder_id}
                    >
                      {syncing === conn.id ? (
                        <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                      ) : (
                        <RefreshCcw className="mr-1 h-4 w-4" />
                      )}
                      {t("syncNow")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => rereadFolder(conn)}
                      disabled={busyRow === conn.id || conn.auth_status !== "AUTHORIZED" || !conn.folder_id}
                      title={t("rereadHint")}
                    >
                      {busyRow === conn.id ? (
                        <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                      ) : (
                        <History className="mr-1 h-4 w-4" />
                      )}
                      {t("rereadFolder")}
                    </Button>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-muted-foreground">{t("frequency")}</span>
                      <Select
                        items={[
                          { value: "inherit", label: t("inheritInterval") },
                          ...["1", "5", "10", "15", "30", "60"].map((m) => ({ value: m, label: m + " min" })),
                        ]}
                        value={conn.sync_interval_minutes ? String(conn.sync_interval_minutes) : "inherit"}
                        onValueChange={(v) => changeInterval(conn, v ?? "inherit")}
                      >
                        <SelectTrigger size="sm" className="w-36 bg-muted">
                          <SelectValue>
                            {conn.sync_interval_minutes ? `${conn.sync_interval_minutes} min` : t("inheritInterval")}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="inherit">{t("inheritInterval")}</SelectItem>
                          {["1", "5", "10", "15", "30", "60"].map((m) => (
                            <SelectItem key={m} value={m}>
                              {m} min
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => disconnect(conn)} disabled={busyRow === conn.id}>
                      <Unlink className="mr-1 h-4 w-4" />
                      {t("disconnect")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-400 hover:bg-red-500/10 hover:text-red-300"
                      onClick={() => removeConnection(conn)}
                      disabled={busyRow === conn.id}
                    >
                      <Trash2 className="mr-1 h-4 w-4" />
                      {tCommon("delete")}
                    </Button>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Link2 className="h-3 w-3" /> {t("readOnly")}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* New connection */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("new")}</DialogTitle>
          </DialogHeader>
          <FormField label={t("emailLabel")} hint={t("emailHint")}>
            <Input
              type="email"
              className="bg-muted"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="tucuenta@hotmail.com"
            />
          </FormField>
          <p className="text-xs text-muted-foreground">{t("noPasswordNote")}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>
              {tCommon("cancel")}
            </Button>
            <Button onClick={createConnection}>{tCommon("create")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Folder picker */}
      <Dialog open={foldersOpen} onOpenChange={setFoldersOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("folderDialog.title")}</DialogTitle>
          </DialogHeader>
          {foldersLoading ? (
            <Loading />
          ) : folders.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("folderDialog.none")}</p>
          ) : (
            <FormField label={t("folderDialog.label")} hint={t("folderDialog.hint")}>
              <Select
                items={folders.map((f) => ({
                  value: f.id,
                  label: f.parentPath ? `${f.parentPath} / ${f.displayName}` : f.displayName,
                }))}
                value={folderChoice}
                onValueChange={(v) => setFolderChoice(v ?? "")}
              >
                <SelectTrigger className="w-full bg-muted">
                  <SelectValue placeholder={t("folderDialog.placeholder")} />
                </SelectTrigger>
                <SelectContent>
                  {folders.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {f.parentPath ? `${f.parentPath} / ` : ""}
                      {f.displayName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          )}
          <p className="text-xs text-muted-foreground">{t("folderDialog.note")}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFoldersOpen(false)}>
              {tCommon("cancel")}
            </Button>
            <Button onClick={saveFolder} disabled={!folderChoice || foldersLoading}>
              {tCommon("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
