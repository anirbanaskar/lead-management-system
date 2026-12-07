"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Field, fieldErrorsOf } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import type { Lookups } from "@/lib/db/queries/taxonomy";
import type { LeadFormValues } from "@/lib/lead-form-values";
import { fmtDate } from "@/lib/format";

interface Duplicate {
  id: string;
  fullName: string;
  stageName: string;
  assigneeName: string | null;
  centreName: string | null;
  createdAt: string;
  canView: boolean;
}

type PhoneCheck =
  | { state: "idle" | "checking" }
  | { state: "invalid"; reason: string }
  | { state: "ok" }
  | { state: "duplicate"; dup: Duplicate };

export function LeadForm({
  mode,
  leadId,
  initial,
  lookups,
  callers,
  canAssign,
  canEditSource,
}: {
  mode: "create" | "edit";
  leadId?: string;
  initial: LeadFormValues;
  lookups: Lookups;
  callers: { id: string; name: string; centreIds: string[] }[];
  canAssign: boolean;
  canEditSource: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [phoneCheck, setPhoneCheck] = useState<PhoneCheck>({ state: "idle" });
  const set = <K extends keyof LeadFormValues>(k: K, val: LeadFormValues[K]) => setV((s) => ({ ...s, [k]: val }));
  const initialPhone = useRef(initial.phone);

  // Live duplicate check, debounced.
  useEffect(() => {
    const phone = v.phone.trim();
    if (phone.replace(/\D/g, "").length < 6 || phone === initialPhone.current) {
      setPhoneCheck({ state: "idle" });
      return;
    }
    setPhoneCheck({ state: "checking" });
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const qs = new URLSearchParams({ phone, ...(leadId ? { exclude: leadId } : {}) });
        const res = await apiFetch<{ valid: boolean; reason?: string; duplicate: Duplicate | null }>(
          `/api/leads/check-phone?${qs}`,
          { signal: ctrl.signal },
        );
        if (!res.valid) setPhoneCheck({ state: "invalid", reason: res.reason ?? "Invalid number" });
        else if (res.duplicate) setPhoneCheck({ state: "duplicate", dup: res.duplicate });
        else setPhoneCheck({ state: "ok" });
      } catch {
        if (!ctrl.signal.aborted) setPhoneCheck({ state: "idle" });
      }
    }, 400);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [v.phone, leadId]);

  const callersForCentre = v.centreId ? callers.filter((c) => c.centreIds.includes(v.centreId)) : callers;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (phoneCheck.state === "duplicate") {
      toast.error("This phone number already belongs to another lead.");
      return;
    }
    setPending(true);
    setErrors({});
    const { assignTo, remarks, ...details } = v;
    if (!canEditSource) delete (details as Partial<LeadFormValues>).sourceId;
    try {
      if (mode === "create") {
        const res = await apiFetch<{ id: string }>("/api/leads", {
          json: { ...details, assignTo: canAssign ? assignTo : "auto", remarks },
        });
        toast.success("Lead added");
        router.push(`/leads/${res.id}`);
      } else {
        const res = await apiFetch<{ changed: string[] }>(`/api/leads/${leadId}`, { method: "PATCH", json: details });
        toast.success(res.changed.length ? "Lead updated" : "No changes");
        router.push(`/leads/${leadId}`);
        router.refresh();
      }
    } catch (err) {
      if (err instanceof ApiError) {
        const dup = (err.details as { duplicate?: Duplicate } | undefined)?.duplicate;
        if (dup) setPhoneCheck({ state: "duplicate", dup });
        setErrors(fieldErrorsOf(err.details));
        toast.error(err.message);
      } else toast.error("Could not save the lead.");
      setPending(false);
    }
  }

  const text = (
    k: keyof LeadFormValues,
    label: string,
    props: React.ComponentProps<typeof Input> = {},
    required = false,
  ) => (
    <Field id={`l-${k}`} label={label} required={required} error={errors[k]}>
      <Input
        id={`l-${k}`}
        value={String(v[k])}
        onChange={(e) => set(k, e.target.value as never)}
        aria-invalid={!!errors[k]}
        required={required}
        className="h-11"
        {...props}
      />
    </Field>
  );

  const select = (
    k: keyof LeadFormValues,
    label: string,
    options: { id: string; name: string }[],
    required = false,
    empty = "—",
  ) => (
    <Field id={`l-${k}`} label={label} required={required} error={errors[k]}>
      <NativeSelect
        id={`l-${k}`}
        value={String(v[k])}
        onChange={(e) => set(k, e.target.value as never)}
        required={required}
        aria-invalid={!!errors[k]}
        className="[&_select]:h-11"
      >
        <option value="">{required ? "Choose…" : empty}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </NativeSelect>
    </Field>
  );

  return (
    <form onSubmit={onSubmit} className="flex max-w-3xl flex-col gap-6" noValidate>
      <Section title="Student">
        {text("fullName", "Student name", { autoComplete: "off", autoFocus: mode === "create" }, true)}
        <div className="flex flex-col gap-1.5">
          {text(
            "phone",
            "Mobile number",
            { type: "tel", inputMode: "tel", autoComplete: "off", placeholder: "98765 43210" },
            true,
          )}
          <PhoneStatus check={phoneCheck} />
        </div>
        {text("altPhone", "Alternate number", { type: "tel", inputMode: "tel" })}
        {text("email", "Email", { type: "email", inputMode: "email" })}
      </Section>

      <Section title="Course">
        {select("centreId", "Centre", lookups.centres, true)}
        {select("programId", "Program", lookups.programs)}
        {select("classId", "Class", lookups.classes)}
        <Field id="l-priority" label="Priority">
          <NativeSelect
            id="l-priority"
            value={v.priority}
            onChange={(e) => set("priority", e.target.value as LeadFormValues["priority"])}
            className="[&_select]:h-11"
          >
            <option value="hot">Hot</option>
            <option value="warm">Warm</option>
            <option value="cold">Cold</option>
          </NativeSelect>
        </Field>
        {canEditSource && select("sourceId", "Source", lookups.sources, true)}
      </Section>

      <Section title="Parent">
        {text("parentName", "Parent name")}
        {text("parentPhone", "Parent mobile", { type: "tel", inputMode: "tel" })}
      </Section>

      <Section title="School and location">
        {text("schoolName", "School")}
        {text("board", "Board", { placeholder: "CBSE / ICSE / State" })}
        {text("medium", "Medium", { placeholder: "English" })}
        {text("marksPercentage", "Marks %", { type: "number", inputMode: "decimal", min: 0, max: 100, step: "0.01" })}
        {text("city", "City")}
        {text("state", "State")}
      </Section>

      {mode === "create" && (
        <Section title="Hand-off">
          {canAssign && (
            <Field id="l-assignTo" label="Assign to" hint="Round-robin picks the next Caller of the chosen centre.">
              <NativeSelect
                id="l-assignTo"
                value={v.assignTo}
                onChange={(e) => set("assignTo", e.target.value)}
                className="[&_select]:h-11"
              >
                <option value="auto">Round-robin (automatic)</option>
                <option value="unassigned">Leave unassigned</option>
                {callersForCentre.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field id="l-remarks" label="First remark" className="sm:col-span-2" hint="Saved as a note on the lead.">
            <Textarea id="l-remarks" value={v.remarks} onChange={(e) => set("remarks", e.target.value)} rows={3} />
          </Field>
        </Section>
      )}

      <div className="bg-background/95 sticky bottom-0 -mx-4 flex gap-2 border-t px-4 py-3 sm:static sm:mx-0 sm:border-0 sm:p-0">
        <Button
          type="submit"
          size="lg"
          className="h-11 flex-1 sm:flex-none"
          disabled={pending || phoneCheck.state === "duplicate"}
        >
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {mode === "create" ? "Add lead" : "Save changes"}
        </Button>
        <Button type="button" variant="outline" size="lg" className="h-11" onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-4 sm:grid-cols-2">
      <legend className="text-muted-foreground mb-3 text-xs font-semibold tracking-wide uppercase">{title}</legend>
      {children}
    </fieldset>
  );
}

function PhoneStatus({ check }: { check: PhoneCheck }) {
  if (check.state === "checking")
    return (
      <p className="text-muted-foreground flex items-center gap-1 text-xs" aria-live="polite">
        <Loader2 className="size-3 animate-spin" aria-hidden /> Checking for duplicates…
      </p>
    );
  if (check.state === "invalid") return <p className="text-destructive text-xs">{check.reason}</p>;
  if (check.state === "ok")
    return (
      <p className="flex items-center gap-1 text-xs text-green-700 dark:text-green-400" aria-live="polite">
        <CheckCircle2 className="size-3" aria-hidden /> New number
      </p>
    );
  if (check.state === "duplicate") {
    const d = check.dup;
    return (
      <div
        role="alert"
        className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40"
      >
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
        <div>
          <p className="font-medium">Already a lead: {d.fullName}</p>
          <p className="text-muted-foreground text-xs">
            {d.stageName} · {d.assigneeName ? `with ${d.assigneeName}` : "unassigned"}
            {d.centreName ? ` · ${d.centreName}` : ""} · added {fmtDate(d.createdAt)}
          </p>
          {d.canView ? (
            <Link href={`/leads/${d.id}`} className="text-primary text-xs font-medium underline">
              Open the existing lead
            </Link>
          ) : (
            <p className="text-xs">It belongs to someone else. Ask an Admin if it should move to you.</p>
          )}
        </div>
      </div>
    );
  }
  return null;
}
