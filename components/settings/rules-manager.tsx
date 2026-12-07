"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Pencil, Plus, Shuffle } from "lucide-react";
import { toast } from "sonner";
import { Field, fieldErrorsOf } from "@/components/forms/field";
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
import type { AssignmentRule } from "@/lib/db/queries/assignment";
import type { Option } from "@/lib/db/queries/taxonomy";
import type { CallerOption } from "@/lib/db/queries/user-admin";

export function RulesManager({
  rules,
  centres,
  programs,
  sources,
  callers,
  editableCentreIds,
}: {
  rules: AssignmentRule[];
  centres: Option[];
  programs: Option[];
  sources: Option[];
  callers: CallerOption[];
  editableCentreIds: string[] | null;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<AssignmentRule | "new" | null>(null);
  const canEditRule = (r: AssignmentRule) =>
    !editableCentreIds || (r.centreId !== null && editableCentreIds.includes(r.centreId));

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Assignment rules</h2>
          <p className="text-muted-foreground max-w-2xl text-sm">
            New leads go round-robin to the active Callers of the lead’s centre. A rule sends matching leads (by centre,
            program and/or source) round-robin to its own group of Callers instead. The first matching rule wins.
          </p>
        </div>
        <Button onClick={() => setEditing("new")}>
          <Plus aria-hidden /> Add rule
        </Button>
      </div>

      <ul className="divide-y rounded-lg border">
        {rules.length === 0 && (
          <li className="text-muted-foreground flex items-center gap-2 p-6 text-sm">
            <Shuffle className="size-4" aria-hidden /> No rules: every centre uses plain round-robin.
          </li>
        )}
        {rules.map((r) => (
          <li key={r.id} className="flex items-start gap-3 p-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{r.name}</span>
                <Badge variant="outline">Priority {r.priority}</Badge>
                {!r.isActive && <Badge variant="secondary">off</Badge>}
              </div>
              <p className="text-muted-foreground mt-0.5 text-xs">
                When{" "}
                {[
                  r.centreName && `centre is ${r.centreName}`,
                  r.programName && `program is ${r.programName}`,
                  r.sourceName && `source is ${r.sourceName}`,
                ]
                  .filter(Boolean)
                  .join(" and ")}{" "}
                → {r.members.map((m) => m.name + (m.isActive ? "" : " (inactive)")).join(", ")}
              </p>
            </div>
            {canEditRule(r) && (
              <Button variant="ghost" size="icon" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}>
                <Pencil />
              </Button>
            )}
          </li>
        ))}
      </ul>

      {editing && (
        <RuleDialog
          rule={editing === "new" ? null : editing}
          centres={centres}
          programs={programs}
          sources={sources}
          callers={callers}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </section>
  );
}

function RuleDialog({
  rule,
  centres,
  programs,
  sources,
  callers,
  onClose,
  onSaved,
}: {
  rule: AssignmentRule | null;
  centres: Option[];
  programs: Option[];
  sources: Option[];
  callers: CallerOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(rule?.name ?? "");
  const [centreId, setCentreId] = useState(rule?.centreId ?? "");
  const [programId, setProgramId] = useState(rule?.programId ?? "");
  const [sourceId, setSourceId] = useState(rule?.sourceId ?? "");
  const [priority, setPriority] = useState(rule?.priority ?? 100);
  const [isActive, setIsActive] = useState(rule?.isActive ?? true);
  const [members, setMembers] = useState<string[]>(rule?.members.map((m) => m.userId) ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  const shownCallers = centreId ? callers.filter((c) => c.centreIds.includes(centreId)) : callers;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setErrors({});
    try {
      await apiFetch(rule ? `/api/settings/assignment-rules/${rule.id}` : "/api/settings/assignment-rules", {
        method: rule ? "PATCH" : "POST",
        json: { name, centreId, programId, sourceId, priority, isActive, memberIds: members },
      });
      toast.success("Rule saved");
      onSaved();
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(fieldErrorsOf(err.details));
        toast.error(err.message);
      } else toast.error("Could not save the rule.");
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{rule ? "Edit rule" : "New assignment rule"}</DialogTitle>
          <DialogDescription>Leave a condition on “Any” to ignore it. Pick at least one.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <Field id="r-name" label="Rule name" required error={errors.name}>
            <Input
              id="r-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              placeholder="NEET leads to senior callers"
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field id="r-centre" label="Centre" error={errors.centreId}>
              <NativeSelect id="r-centre" value={centreId} onChange={(e) => setCentreId(e.target.value)}>
                <option value="">Any</option>
                {centres.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field id="r-program" label="Program">
              <NativeSelect id="r-program" value={programId} onChange={(e) => setProgramId(e.target.value)}>
                <option value="">Any</option>
                {programs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field id="r-source" label="Source">
              <NativeSelect id="r-source" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                <option value="">Any</option>
                {sources.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Callers in this rotation</legend>
            {errors.memberIds && <p className="text-destructive text-xs">{errors.memberIds}</p>}
            <div className="grid max-h-48 gap-2 overflow-y-auto rounded-lg border p-3 sm:grid-cols-2">
              {shownCallers.length === 0 && (
                <p className="text-muted-foreground text-sm">No active Callers for this centre.</p>
              )}
              {shownCallers.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={members.includes(c.id)}
                    onCheckedChange={(v) => setMembers((m) => (v ? [...m, c.id] : m.filter((x) => x !== c.id)))}
                  />
                  {c.name}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex items-end justify-between gap-4">
            <Field id="r-priority" label="Priority" hint="Lower number is checked first">
              <Input
                id="r-priority"
                type="number"
                min={1}
                max={1000}
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value))}
                className="w-24"
              />
            </Field>
            <div className="flex items-center gap-2 pb-2">
              <Switch id="r-active" checked={isActive} onCheckedChange={setIsActive} />
              <Label htmlFor="r-active">Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              Save rule
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
