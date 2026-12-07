"use client";

import { useState, type FormEvent } from "react";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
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
import type { FormField, IntegrationForm } from "@/lib/db/queries/integrations";
import {
  MAPPING_TARGETS,
  normKey,
  REF_TARGETS,
  type FieldMapping,
  type MappingTarget,
  type RefTarget,
  type ValueMapping,
} from "@/lib/domain/lead-fields";

interface Opt {
  id: string;
  name: string;
}
export interface FormOptions {
  centres: Opt[];
  classes: Opt[];
  programs: Opt[];
  sources: Opt[];
  callers: Opt[];
}

const GROUPS = [...new Set(MAPPING_TARGETS.map((t) => t.group))];
const REF_LABEL: Record<RefTarget, string> = { centre: "Centre", class: "Class", program: "Program", source: "Source" };

/** Edit one Meta / Google form: defaults, field mapping and answer matching. */
export function FormDialog({
  form,
  options,
  unmatched,
  onClose,
  onSaved,
}: {
  form: IntegrationForm;
  options: FormOptions;
  unmatched: { target: RefTarget; text: string; count: number }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [formName, setFormName] = useState(form.formName ?? "");
  const [isActive, setIsActive] = useState(form.isActive);
  const [d, setD] = useState({
    defaultCentreId: form.defaultCentreId ?? "",
    defaultProgramId: form.defaultProgramId ?? "",
    defaultClassId: form.defaultClassId ?? "",
    defaultSourceId: form.defaultSourceId ?? "",
    defaultAssigneeId: form.defaultAssigneeId ?? "",
  });
  const [fields, setFields] = useState<FormField[]>(form.fields);
  const [mapping, setMapping] = useState<FieldMapping>(form.fieldMapping);
  // Flatten the value mapping into editable rows.
  const [answers, setAnswers] = useState<{ target: RefTarget; text: string; id: string }[]>(() => {
    const rows: { target: RefTarget; text: string; id: string }[] = [];
    for (const t of REF_TARGETS)
      for (const [k, v] of Object.entries(form.valueMapping?.[t] ?? {})) rows.push({ target: t, text: k, id: v });
    for (const u of unmatched) {
      if (!rows.some((r) => r.target === u.target && normKey(r.text) === normKey(u.text))) {
        rows.push({ target: u.target, text: u.text, id: "__" });
      }
    }
    return rows;
  });
  const [pending, setPending] = useState(false);
  const [detecting, setDetecting] = useState(false);

  const refOptions: Record<RefTarget, Opt[]> = {
    centre: options.centres,
    class: options.classes,
    program: options.programs,
    source: options.sources,
  };
  const keys = [...new Set([...fields.map((f) => f.key), ...Object.keys(mapping)])];
  const fieldByKey = new Map(fields.map((f) => [f.key, f]));
  const mapsPhone = Object.values(mapping).includes("phone");

  async function detect() {
    setDetecting(true);
    try {
      const r = await apiFetch<{ fields: FormField[] }>(`/api/integrations/forms/${form.id}/detect-fields`, {
        method: "POST",
      });
      setFields(r.fields);
      toast.success(`Found ${r.fields.length} fields`);
      onSaved(); // refresh server data (new suggested mappings)
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not read the form.");
    } finally {
      setDetecting(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const valueMapping: ValueMapping = {};
    for (const a of answers) {
      if (!a.text.trim() || a.id === "__") continue;
      valueMapping[a.target] = { ...(valueMapping[a.target] ?? {}), [normKey(a.text)]: a.id };
    }
    setPending(true);
    try {
      await apiFetch(`/api/integrations/forms/${form.id}`, {
        method: "PATCH",
        json: { formName, isActive, ...d, fieldMapping: mapping, valueMapping },
      });
      toast.success("Form saved");
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save the form.");
      setPending(false);
    }
  }

  const sel = (key: keyof typeof d, label: string, list: Opt[], none: string) => (
    <Field id={`f-${key}`} label={label}>
      <NativeSelect id={`f-${key}`} value={d[key]} onChange={(e) => setD({ ...d, [key]: e.target.value })}>
        <option value="">{none}</option>
        {list.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </NativeSelect>
    </Field>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{form.platform === "meta" ? "Meta lead form" : "Google Ads lead form"}</DialogTitle>
          <DialogDescription>
            Form id{" "}
            {form.externalFormId.startsWith("pending:") ? "— set by the first lead Google sends" : form.externalFormId}
            {form.pageName ? ` · Page ${form.pageName}` : ""}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-5">
          <div className="flex items-end gap-4">
            <Field id="f-name" label="Name" className="flex-1">
              <Input id="f-name" value={formName} onChange={(e) => setFormName(e.target.value)} required />
            </Field>
            <div className="flex items-center gap-2 pb-2">
              <Switch id="f-active" checked={isActive} onCheckedChange={setIsActive} />
              <Label htmlFor="f-active">Receiving leads</Label>
            </div>
          </div>

          <section className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold">Defaults for leads from this form</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {sel("defaultCentreId", "Centre", options.centres, "— From the answer —")}
              {sel("defaultProgramId", "Program", options.programs, "— From the answer —")}
              {sel("defaultClassId", "Class", options.classes, "— From the answer —")}
              {sel("defaultSourceId", "Source", options.sources, "— Platform default —")}
              <div className="sm:col-span-2">
                {sel(
                  "defaultAssigneeId",
                  "Assign to",
                  options.callers,
                  "Automatically (rules → round-robin in the centre)",
                )}
              </div>
            </div>
            <p className="text-muted-foreground text-xs">
              Without a centre (from the answer or this default) the lead goes to the Unassigned queue for Admins.
            </p>
          </section>

          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Form fields</h3>
              <Button type="button" variant="outline" size="sm" onClick={detect} disabled={detecting}>
                <RefreshCw className={detecting ? "animate-spin" : undefined} aria-hidden />
                {form.platform === "meta" ? "Read fields from the latest lead" : "Read fields from the last delivery"}
              </Button>
            </div>
            {keys.length === 0 ? (
              <p className="text-muted-foreground rounded-lg border p-4 text-sm">
                {form.platform === "meta"
                  ? "No fields yet. Press the button above, or wait for the first lead."
                  : "No fields yet. In Google Ads, open the lead form’s webhook settings and press “Send test data”."}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {keys.map((k) => {
                  const f = fieldByKey.get(k);
                  return (
                    <li key={k} className="grid items-center gap-2 p-2.5 sm:grid-cols-[1fr_14rem]">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{f?.label || k}</div>
                        <div className="text-muted-foreground truncate text-xs">
                          {f?.label && f.label !== k ? `${k} · ` : ""}
                          {f?.sample ? `e.g. ${f.sample}` : ""}
                        </div>
                      </div>
                      <NativeSelect
                        aria-label={`Field for ${f?.label || k}`}
                        value={mapping[k] ?? "custom"}
                        onChange={(e) => setMapping({ ...mapping, [k]: e.target.value as MappingTarget })}
                      >
                        <option value="custom">Keep as extra field</option>
                        <option value="">Ignore</option>
                        {GROUPS.map((g) => (
                          <optgroup key={g} label={g}>
                            {MAPPING_TARGETS.filter((x) => x.group === g && !("importOnly" in x)).map((x) => (
                              <option key={x.key} value={x.key}>
                                {x.label}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </NativeSelect>
                    </li>
                  );
                })}
              </ul>
            )}
            {keys.length > 0 && !mapsPhone && (
              <p className="text-destructive text-xs">
                Map one field to Phone, or leads from this form can’t be saved.
              </p>
            )}
          </section>

          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">Answer matching</h3>
            <p className="text-muted-foreground text-xs">
              Answers like “class_10” or “Class X” are matched to your Settings automatically. Add a rule for answers
              that aren’t (those already received are listed).
            </p>
            {answers.map((a, i) => (
              <div key={i} className="grid items-center gap-2 sm:grid-cols-[7rem_1fr_1fr_auto]">
                <NativeSelect
                  aria-label="List"
                  value={a.target}
                  onChange={(e) =>
                    setAnswers(
                      answers.map((x, j) => (j === i ? { ...x, target: e.target.value as RefTarget, id: "__" } : x)),
                    )
                  }
                >
                  {REF_TARGETS.map((t) => (
                    <option key={t} value={t}>
                      {REF_LABEL[t]}
                    </option>
                  ))}
                </NativeSelect>
                <Input
                  aria-label="Answer"
                  placeholder="Answer text"
                  value={a.text}
                  onChange={(e) => setAnswers(answers.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                />
                <NativeSelect
                  aria-label="Means"
                  value={a.id}
                  onChange={(e) => setAnswers(answers.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)))}
                >
                  <option value="__" disabled>
                    Means…
                  </option>
                  <option value="">Leave blank</option>
                  {refOptions[a.target].map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </NativeSelect>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Remove rule"
                  onClick={() => setAnswers(answers.filter((_, j) => j !== i))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAnswers([...answers, { target: "class", text: "", id: "__" }])}
              >
                <Plus aria-hidden /> Add rule
              </Button>
            </div>
          </section>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              Save form
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
