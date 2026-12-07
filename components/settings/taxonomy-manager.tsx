"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Lock, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Field, fieldErrorsOf } from "@/components/forms/field";
import { ColorBadge } from "@/components/leads/badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import {
  STATUS_CATEGORIES,
  STATUS_CATEGORY_LABEL,
  TAXONOMIES,
  type FieldDef,
  type StatusCategory,
  type TaxonomyKind,
  type TaxonomyRow,
} from "@/lib/taxonomy";
import { cn } from "@/lib/utils";

type StageRef = { id: string; name: string; color: string };

const CATEGORY_TONE: Record<StatusCategory, string> = {
  positive: "text-green-700 dark:text-green-400",
  neutral: "text-amber-700 dark:text-amber-400",
  not_connected: "text-slate-600 dark:text-slate-400",
  negative: "text-red-700 dark:text-red-400",
  invalid: "text-violet-700 dark:text-violet-400",
};

export function TaxonomyManager({
  kind,
  rows,
  canEdit,
  stages,
}: {
  kind: TaxonomyKind;
  rows: TaxonomyRow[];
  canEdit: boolean;
  stages: StageRef[];
}) {
  const def = TAXONOMIES[kind];
  const router = useRouter();
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<TaxonomyRow | "new" | null>(null);
  const [busy, startTransition] = useTransition();

  const visible = useMemo(() => rows.filter((r) => showInactive || r.isActive), [rows, showInactive]);
  const inactiveCount = rows.length - rows.filter((r) => r.isActive).length;
  const stageName = (id: unknown) => stages.find((s) => s.id === id);

  function refresh() {
    startTransition(() => router.refresh());
  }

  async function toggleActive(row: TaxonomyRow, isActive: boolean) {
    try {
      await apiFetch(`/api/settings/${kind}/${row.id}`, { method: "PATCH", json: { isActive } });
      toast.success(`${row.name} ${isActive ? "switched on" : "switched off"}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not update.");
    }
  }

  async function move(index: number, dir: -1 | 1) {
    const ordered = rows.map((r) => r.id); // full list incl. inactive keeps their positions
    const a = ordered.indexOf(visible[index].id);
    const b = ordered.indexOf(visible[index + dir].id);
    [ordered[a], ordered[b]] = [ordered[b], ordered[a]];
    try {
      await apiFetch(`/api/settings/${kind}/reorder`, { json: { ids: ordered } });
      refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not reorder.");
    }
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby="tax-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="tax-title" className="text-lg font-semibold">
            {def.label}
          </h2>
          <p className="text-muted-foreground text-sm">{def.description}</p>
          {!canEdit && (
            <p className="text-muted-foreground mt-1 flex items-center gap-1 text-xs">
              <Lock className="size-3" aria-hidden />
              {def.permission === "global"
                ? "Only the Super Admin can change this list."
                : "The Super Admin hasn't allowed Admins to change this list."}
            </p>
          )}
        </div>
        <div className="flex items-center gap-3">
          {inactiveCount > 0 && (
            <label className="text-muted-foreground flex items-center gap-2 text-sm">
              <Checkbox checked={showInactive} onCheckedChange={(v) => setShowInactive(!!v)} />
              Show {inactiveCount} switched off
            </label>
          )}
          {canEdit && (
            <Button onClick={() => setEditing("new")}>
              <Plus aria-hidden /> Add {def.singular}
            </Button>
          )}
        </div>
      </div>

      <ul className={cn("divide-y rounded-lg border", busy && "opacity-70")}>
        {visible.length === 0 && <li className="text-muted-foreground p-6 text-center text-sm">Nothing here yet.</li>}
        {visible.map((row, i) => (
          <li key={row.id} className={cn("flex items-center gap-3 px-3 py-2.5", !row.isActive && "bg-muted/40")}>
            {canEdit && (
              <div className="flex flex-col">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Move ${row.name} up`}
                  disabled={i === 0 || busy}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Move ${row.name} down`}
                  disabled={i === visible.length - 1 || busy}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown />
                </Button>
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {"color" in row && typeof row.color === "string" ? (
                  <ColorBadge color={row.color}>{String(row.name)}</ColorBadge>
                ) : (
                  <span className={cn("font-medium", !row.isActive && "text-muted-foreground line-through")}>
                    {String(row.name)}
                  </span>
                )}
                {row.code && (
                  <Badge variant="outline" className="text-[10px]" title="Built-in: used by the app's logic">
                    system
                  </Badge>
                )}
                {!row.isActive && <Badge variant="secondary">off</Badge>}
              </div>
              <RowSummary kind={kind} row={row} stage={stageName(row.mapsToStageId)} />
            </div>

            <Switch
              checked={row.isActive}
              disabled={!canEdit || (!!row.code && row.isActive)}
              onCheckedChange={(v) => toggleActive(row, v)}
              aria-label={`${row.name} is ${row.isActive ? "on" : "off"}`}
            />
            {canEdit && (
              <Button variant="ghost" size="icon" aria-label={`Edit ${row.name}`} onClick={() => setEditing(row)}>
                <Pencil />
              </Button>
            )}
          </li>
        ))}
      </ul>

      {editing && (
        <TaxonomyDialog
          kind={kind}
          row={editing === "new" ? null : editing}
          stages={stages}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
    </section>
  );
}

function RowSummary({ kind, row, stage }: { kind: TaxonomyKind; row: TaxonomyRow; stage?: StageRef }) {
  if (kind === "centres") {
    const parts = [row.city, row.address, row.phone].filter(Boolean) as string[];
    return parts.length ? <p className="text-muted-foreground truncate text-xs">{parts.join(" · ")}</p> : null;
  }
  if (kind === "stages") {
    const label = { open: "Open", won: "Won", lost: "Lost" }[String(row.kind) as "open"];
    return <p className="text-muted-foreground text-xs">{label}</p>;
  }
  if (kind === "call-statuses") {
    const cat = row.category as StatusCategory;
    return (
      <p className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
        <span className={CATEGORY_TONE[cat]}>{STATUS_CATEGORY_LABEL[cat]}</span>
        {row.requiresFollowUp ? <span>Needs follow-up</span> : null}
        {row.isTerminal ? <span>Closes lead</span> : null}
        {!row.countsAsConnected ? <span>Not connected</span> : null}
        {stage ? <span>→ {stage.name}</span> : null}
      </p>
    );
  }
  return null;
}

function TaxonomyDialog({
  kind,
  row,
  stages,
  onClose,
  onSaved,
}: {
  kind: TaxonomyKind;
  row: TaxonomyRow | null;
  stages: StageRef[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const def = TAXONOMIES[kind];
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    const init: Record<string, unknown> = {};
    for (const f of def.fields) {
      init[f.key] =
        row?.[f.key] ??
        (f.type === "boolean"
          ? false
          : f.type === "color"
            ? "#6366f1"
            : f.type === "select"
              ? f.options[0].value
              : f.type === "stage-ref"
                ? ""
                : "");
    }
    return init;
  });
  const set = (k: string, v: unknown) => setValues((s) => ({ ...s, [k]: v }));
  const locked = (f: FieldDef) => !!row?.code && kind === "stages" && f.key === "kind";

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setErrors({});
    const body = { ...values };
    for (const f of def.fields) if (f.type === "stage-ref" && !body[f.key]) body[f.key] = null;
    try {
      await apiFetch(row ? `/api/settings/${kind}/${row.id}` : `/api/settings/${kind}`, {
        method: row ? "PATCH" : "POST",
        json: body,
      });
      toast.success(row ? "Saved" : `${String(values.name)} added`);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(fieldErrorsOf(err.details));
        toast.error(err.message);
      } else toast.error("Could not save.");
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{row ? `Edit ${def.singular}` : `Add ${def.singular}`}</DialogTitle>
          {row?.code && <DialogDescription>Built-in item: you can rename it, but not switch it off.</DialogDescription>}
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          {def.fields.map((f) => {
            const id = `tx-${f.key}`;
            const err = errors[f.key];
            switch (f.type) {
              case "text":
                return (
                  <Field key={f.key} id={id} label={f.label} required={f.required} error={err}>
                    <Input
                      id={id}
                      value={String(values[f.key] ?? "")}
                      maxLength={f.max}
                      required={f.required}
                      autoFocus={f.key === "name"}
                      aria-invalid={!!err}
                      onChange={(e) => set(f.key, e.target.value)}
                    />
                  </Field>
                );
              case "color":
                return (
                  <Field key={f.key} id={id} label={f.label} error={err}>
                    <div className="flex items-center gap-2">
                      <input
                        id={id}
                        type="color"
                        value={String(values[f.key])}
                        onChange={(e) => set(f.key, e.target.value)}
                        className="h-10 w-14 cursor-pointer rounded-md border bg-transparent p-1"
                      />
                      <ColorBadge color={String(values[f.key])}>{String(values.name || "Preview")}</ColorBadge>
                    </div>
                  </Field>
                );
              case "select":
                return (
                  <Field
                    key={f.key}
                    id={id}
                    label={f.label}
                    error={err}
                    hint={locked(f) ? "Built-in stage: type is fixed." : undefined}
                  >
                    <NativeSelect
                      id={id}
                      value={String(values[f.key])}
                      disabled={locked(f)}
                      onChange={(e) => set(f.key, e.target.value)}
                    >
                      {f.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                );
              case "stage-ref":
                return (
                  <Field
                    key={f.key}
                    id={id}
                    label={f.label}
                    error={err}
                    hint="Leads move forward to this stage when a caller picks the status."
                  >
                    <NativeSelect
                      id={id}
                      value={String(values[f.key] ?? "")}
                      onChange={(e) => set(f.key, e.target.value)}
                    >
                      <option value="">No change</option>
                      {stages.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                );
              case "boolean":
                return (
                  <div key={f.key} className="flex items-start justify-between gap-4">
                    <div>
                      <Label htmlFor={id}>{f.label}</Label>
                      {f.hint && <p className="text-muted-foreground text-xs">{f.hint}</p>}
                      {err && <p className="text-destructive text-xs">{err}</p>}
                    </div>
                    <Switch id={id} checked={!!values[f.key]} onCheckedChange={(v) => set(f.key, v)} />
                  </div>
                );
            }
          })}
          {kind === "call-statuses" && (
            <p className="text-muted-foreground text-xs">
              Categories: {STATUS_CATEGORIES.map((c) => STATUS_CATEGORY_LABEL[c]).join(", ")}. A status can either need
              a follow-up or close the lead, not both.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {row ? "Save" : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
