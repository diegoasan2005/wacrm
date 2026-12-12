"use client";

// ============================================================
// Generic CRUD manager for the transactions configuration tabs:
// list table + create/edit dialog driven by field descriptors.
// The nine simple sections (banks, accounts, senders, rules,
// exclusions, regex, …) are thin descriptors over this component.
// ============================================================

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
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
import { EmptyState, FormField, Loading, TxPanelHead } from "./ui-bits";

export interface FieldSpec {
  key: string;
  label: string;
  type:
    | "text"
    | "textarea"
    | "number"
    | "switch"
    | "select"
    | "date"
    | "bank"
    | "account"
    | "connection"
    | "template";
  required?: boolean;
  placeholder?: string;
  hint?: string;
  options?: Array<{ value: string; label: string }>;
  defaultValue?: unknown;
  wide?: boolean;
}

export interface ColumnSpec<T> {
  key: string;
  label: string;
  render?: (row: T) => ReactNode;
  className?: string;
}

export interface ManagerLabels {
  title: string;
  description?: string;
  newItem: string;
  editItem: string;
  empty: string;
  deleteConfirm: string;
  save: string;
  cancel: string;
}

interface ReferenceLists {
  banks: Array<{ id: string; name: string }>;
  bankAccounts: Array<{ id: string; name: string; bank?: { name?: string } }>;
  connections: Array<{ id: string; email: string }>;
  templates: Array<{ id: string; name: string }>;
}

function useReferences(needs: Set<string>) {
  const [refs, setRefs] = useState<ReferenceLists>({
    banks: [],
    bankAccounts: [],
    connections: [],
    templates: [],
  });
  useEffect(() => {
    const load = async () => {
      const wants: Array<Promise<void>> = [];
      const next: ReferenceLists = { banks: [], bankAccounts: [], connections: [], templates: [] };
      if (needs.has("bank")) {
        wants.push(
          fetch("/api/transactions/banks", { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => {
              next.banks = d.banks ?? [];
            })
            .catch(() => undefined),
        );
      }
      if (needs.has("account")) {
        wants.push(
          fetch("/api/transactions/bank-accounts", { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => {
              next.bankAccounts = d.bankAccounts ?? [];
            })
            .catch(() => undefined),
        );
      }
      if (needs.has("connection")) {
        wants.push(
          fetch("/api/transactions/connections", { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => {
              next.connections = d.connections ?? [];
            })
            .catch(() => undefined),
        );
      }
      if (needs.has("template")) {
        wants.push(
          fetch("/api/transactions/templates", { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => {
              next.templates = d.templates ?? [];
            })
            .catch(() => undefined),
        );
      }
      await Promise.all(wants);
      setRefs(next);
    };
    void load();
    // Field descriptors are static per section — run once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return refs;
}

export function ResourceManager<T extends { id: string }>({
  listKey,
  endpoint,
  fields,
  columns,
  canManage,
  labels,
  transformSubmit,
  rowToForm,
  headerActions,
  extraRowActions,
}: {
  listKey: string;
  rowKey: string;
  endpoint: string;
  fields: FieldSpec[];
  columns: Array<ColumnSpec<T>>;
  canManage: boolean;
  labels: ManagerLabels;
  transformSubmit?: (draft: Record<string, unknown>) => Record<string, unknown>;
  rowToForm?: (row: T) => Record<string, unknown>;
  headerActions?: ReactNode;
  extraRowActions?: (row: T, reload: () => void) => ReactNode;
}) {
  const [rows, setRows] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Record<string, unknown> | null>(null);
  const [saving, setSaving] = useState(false);

  const needs = useMemo(
    () => new Set(fields.map((f) => f.type).filter((t) => ["bank", "account", "connection", "template"].includes(t))),
    [fields],
  );
  const refs = useReferences(needs);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(endpoint, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setRows((data[listKey] as T[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, [endpoint, listKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    const base: Record<string, unknown> = {};
    for (const f of fields) {
      if (f.defaultValue !== undefined) base[f.key] = f.defaultValue;
      else if (f.type === "switch") base[f.key] = f.defaultValue ?? true;
    }
    setDraft(base);
  };
  const openEdit = (row: T) => {
    if (rowToForm) {
      setDraft({ ...rowToForm(row), id: row.id });
      return;
    }
    const form: Record<string, unknown> = {};
    for (const f of fields) form[f.key] = (row as Record<string, unknown>)[f.key] ?? (f.type === "switch" ? false : "");
    // The id is what makes save() PATCH this row instead of POSTing a
    // duplicate — without it edit silently became create.
    form.id = row.id;
    setDraft(form);
  };

  const save = async () => {
    if (!draft) return;
    for (const f of fields) {
      if (f.required) {
        const v = draft[f.key];
        if (v === undefined || v === null || v === "" || (f.type === "switch" && v !== true && f.required)) {
          if (f.type !== "switch") {
            toast.error(`${f.label} es obligatorio`);
            return;
          }
        }
      }
    }
    const payload = transformSubmit ? transformSubmit(draft) : draft;
    setSaving(true);
    try {
      const id = draft.id as string | undefined;
      const res = await fetch(id ? `${endpoint}/${id}` : endpoint, {
        method: id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? ("No se pudo guardar (HTTP " + res.status + ")"));
        return;
      }
      toast.success(id ? "Cambios guardados" : "Creado correctamente");
      setDraft(null);
      await load();
    } catch {
      toast.error("No se pudo guardar");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm(labels.deleteConfirm)) return;
    const res = await fetch(`${endpoint}/${id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? ("No se pudo eliminar (HTTP " + res.status + ")"));
      return;
    }
    await load();
  };

  return (
    <div>
      <TxPanelHead
        title={labels.title}
        description={labels.description}
        action={
          <>
            {headerActions}
            {canManage ? (
              <Button onClick={openCreate}>
                <Plus className="mr-1 h-4 w-4" />
                {labels.newItem}
              </Button>
            ) : null}
          </>
        }
      />

      {loading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState text={labels.empty} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                {columns.map((c) => (
                  <th key={c.key} className={`px-3 py-2 font-medium ${c.className ?? ""}`}>
                    {c.label}
                  </th>
                ))}
                {canManage || extraRowActions ? (
                  <th className="w-24 px-3 py-2 font-medium">Acciones</th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b last:border-0 hover:bg-muted/40">
                  {columns.map((c) => (
                    <td key={c.key} className={`px-3 py-2 align-middle ${c.className ?? ""}`}>
                      {c.render ? c.render(row) : String((row as Record<string, unknown>)[c.key] ?? "—")}
                    </td>
                  ))}
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      {extraRowActions?.(row, load)}
                      {canManage ? (
                        <>
                          <Button variant="ghost" size="icon-sm" onClick={() => openEdit(row)} title={labels.editItem}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => remove(row.id)}
                            className="text-red-400 hover:bg-red-500/10 hover:text-red-300"
                            title="Eliminar"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{draft?.id ? labels.editItem : labels.newItem}</DialogTitle>
          </DialogHeader>
          {draft ? (
            <div className="grid max-h-[min(65vh,calc(100dvh-15rem))] grid-cols-1 gap-3 overflow-y-auto sm:grid-cols-2">
              {fields.map((f) => {
                const value = draft[f.key];
                // Resolved label for the trigger — base-ui renders the
                // raw value when SelectValue has neither items nor children.
                const optionLabel =
                  f.type === "select"
                    ? f.options?.find((o) => o.value === String(value ?? ""))?.label
                    : f.type === "bank"
                      ? refs.banks.find((b) => b.id === value)?.name
                      : f.type === "account"
                        ? refs.bankAccounts.find((a) => a.id === value)?.name
                        : f.type === "connection"
                          ? refs.connections.find((c) => c.id === value)?.email
                          : f.type === "template"
                            ? refs.templates.find((t) => t.id === value)?.name
                            : undefined;
                // Root-level items: base-ui resolves the trigger label
                // from these when SelectValue children come out undefined.
                const selectItems =
                  f.type === "select"
                    ? (f.options ?? [])
                    : f.type === "bank"
                      ? refs.banks.map((b) => ({ value: b.id, label: b.name }))
                      : f.type === "account"
                        ? refs.bankAccounts.map((a) => ({ value: a.id, label: a.name }))
                        : f.type === "connection"
                          ? refs.connections.map((c) => ({ value: c.id, label: c.email }))
                          : f.type === "template"
                            ? refs.templates.map((t) => ({ value: t.id, label: t.name }))
                            : [];
                return (
                  <FormField
                    key={f.key}
                    label={f.label + (f.required ? " *" : "")}
                    hint={f.hint}
                    className={f.wide ? "sm:col-span-2" : undefined}
                  >
                    {f.type === "switch" ? (
                      <Switch
                        checked={Boolean(value)}
                        onCheckedChange={(checked: boolean) => setDraft({ ...draft, [f.key]: checked })}
                      />
                    ) : f.type === "textarea" ? (
                      <Textarea
                        value={String(value ?? "")}
                        onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
                        placeholder={f.placeholder}
                        className="min-h-24 bg-muted font-mono text-foreground"
                      />
                    ) : f.type === "select" || f.type === "bank" || f.type === "account" || f.type === "connection" || f.type === "template" ? (
                      <Select
                        items={selectItems}
                        value={String(value ?? "")}
                        onValueChange={(v) => setDraft({ ...draft, [f.key]: v ?? "" })}
                      >
                        <SelectTrigger className="w-full bg-muted">
                          <SelectValue placeholder={f.placeholder ?? "Selecciona…"}>
                            {value ? optionLabel : null}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {f.type === "bank"
                            ? refs.banks.map((b) => (
                                <SelectItem key={b.id} value={b.id}>
                                  {b.name}
                                </SelectItem>
                              ))
                            : f.type === "account"
                              ? refs.bankAccounts.map((a) => (
                                  <SelectItem key={a.id} value={a.id}>
                                    {a.bank?.name ? `${a.bank.name} · ` : ""}
                                    {a.name}
                                  </SelectItem>
                                ))
                              : f.type === "connection"
                                ? refs.connections.map((c) => (
                                    <SelectItem key={c.id} value={c.id}>
                                      {c.email}
                                    </SelectItem>
                                  ))
                                : f.type === "template"
                                  ? refs.templates.map((t) => (
                                      <SelectItem key={t.id} value={t.id}>
                                        {t.name}
                                      </SelectItem>
                                    ))
                                  : (f.options ?? []).map((o) => (
                                      <SelectItem key={o.value} value={o.value}>
                                        {o.label}
                                      </SelectItem>
                                    ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
                        value={String(value ?? "")}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            [f.key]: f.type === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value,
                          })
                        }
                        placeholder={f.placeholder}
                        className="bg-muted text-foreground"
                      />
                    )}
                  </FormField>
                );
              })}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)} disabled={saving}>
              {labels.cancel}
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              {labels.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
