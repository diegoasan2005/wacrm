"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Section header — mirrors settings-panel-head. `stacked` keeps the
 *  title full-width with the actions wrapping below it: use it when
 *  the header carries MANY buttons, otherwise the shrink-0 action row
 *  crushes the title into a sliver on wide screens. */
export function TxPanelHead({
  title,
  description,
  action,
  stacked,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  stacked?: boolean;
}) {
  return (
    <div
      className={cn(
        "mb-5 flex flex-col gap-3",
        !stacked && "sm:flex-row sm:items-start sm:justify-between",
      )}
    >
      <div className="min-w-0">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">{title}</h2>
        {description ? (
          <p className="mt-1 max-w-[62ch] text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className={cn("flex flex-wrap gap-2", !stacked && "shrink-0")}>{action}</div> : null}
    </div>
  );
}

const TONES: Record<string, string> = {
  green: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
  amber: "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300",
  red: "border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-300",
  blue: "border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-300",
  gray: "border-border bg-muted text-muted-foreground",
  violet: "border-violet-500/40 bg-violet-500/10 text-violet-600 dark:text-violet-300",
};

/** Colored status chip — always pairs color with text (§89). */
export function StatusBadge({
  tone,
  children,
  className,
}: {
  tone: keyof typeof TONES;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function EmptyState({ text }: { text: string }) {
  return (
    <p className="rounded-lg border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
      {text}
    </p>
  );
}

export function Loading() {
  return (
    <div className="flex justify-center py-10">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
    </div>
  );
}

export function FormField({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label className="block text-xs font-medium text-muted-foreground">{label}</label>
      {children}
      {hint ? <p className="text-[11px] text-muted-foreground/80">{hint}</p> : null}
    </div>
  );
}

export function ReadOnlyField({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <FormField label={label} hint={hint}>
      <div className="flex h-8 items-center gap-2 rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground">
        <span className="truncate">{value}</span>
      </div>
    </FormField>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard.writeText(text)}
      className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      {label}
    </button>
  );
}
