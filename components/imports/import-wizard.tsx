"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ImportStatusBadge } from "@/components/imports/import-status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import type { ImportDefaults, ImportJob } from "@/lib/db/queries/imports";
import {
  MAPPING_TARGETS,
  type FieldMapping,
  type MappingTarget,
  type RefTarget,
  type ValueMapping,
} from "@/lib/domain/lead-fields";
import { formatPhone } from "@/lib/domain/phone";
import type { ImportPreview, RunProgress } from "@/lib/services/imports";
import { cn } from "@/lib/utils";

interface Opt {
  id: string;
  name: string;
}

export interface WizardOptions {
  centres: Opt[];
  classes: Opt[];
  programs: Opt[];
  sources: Opt[];
  callers: Opt[];
}

type Step = "map" | "preview" | "run" | "done";

const REF_LABEL: Record<RefTarget, string> = { centre: "Centre", class: "Class", program: "Program", source: "Source" };
const GROUPS = [...new Set(MAPPING_TARGETS.map((t) => t.group))];

function initialStep(status: ImportJob["status"]): Step {
  if (status === "running") return "run";
  if (status === "completed" || status === "cancelled" || status === "failed") return "done";
  return "map";
}

export function ImportWizard({
  job,
  samples,
  options,
}: {
  job: ImportJob;
  samples: Record<string, string[]>;
  options: WizardOptions;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(initialStep(job.status));
  const [mapping, setMapping] = useState<FieldMapping>(job.columnMapping);
  const [defaults, setDefaults] = useState<ImportDefaults>({ assignee: "auto", ...job.defaults });
  const [duplicateMode, setDuplicateMode] = useState(job.duplicateMode);
  const [valueMapping, setValueMapping] = useState<ValueMapping>(job.valueMapping ?? {});
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [paused, setPaused] = useState(false);
  const stopRef = useRef(false);

  const refOptions: Record<RefTarget, Opt[]> = {
    centre: options.centres,
    class: options.classes,
    program: options.programs,
    source: options.sources,
  };

  async function saveConfig(vm = valueMapping) {
    await apiFetch(`/api/imports/${job.id}/config`, {
      json: { columnMapping: mapping, valueMapping: vm, defaults, duplicateMode },
    });
  }

  async function loadPreview() {
    setPreview(await apiFetch<ImportPreview>(`/api/imports/${job.id}/preview`));
  }

  async function toPreview(vm = valueMapping) {
    setBusy(true);
    try {
      await saveConfig(vm);
      await loadPreview();
      setStep("preview");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not check the file.");
    } finally {
      setBusy(false);
    }
  }

  async function runLoop() {
    stopRef.current = false;
    setPaused(false);
    setStep("run");
    for (;;) {
      if (stopRef.current) {
        setPaused(true);
        return;
      }
      try {
        const p = await apiFetch<RunProgress>(`/api/imports/${job.id}/run`, { method: "POST" });
        setProgress(p);
        if (p.done) {
          setStep("done");
          router.refresh();
          return;
        }
      } catch (err) {
        toast.error(err instanceof ApiError ? err.message : "The import stopped. Press Resume to continue.");
        setPaused(true);
        if (err instanceof ApiError && err.status === 400) setStep("preview");
        return;
      }
    }
  }

  // Coming back to an import that was running (closed tab, lost network): continue it.
  useEffect(() => {
    if (job.status !== "running") return;
    const t = setTimeout(() => void runLoop(), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function cancel() {
    if (!window.confirm("Cancel this import? Leads already added stay; the remaining rows are not imported.")) return;
    stopRef.current = true;
    try {
      await apiFetch(`/api/imports/${job.id}/cancel`, { method: "POST" });
      router.refresh();
      setStep("done");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not cancel.");
    }
  }

  const used = new Map<string, number>();
  for (const t of Object.values(mapping)) if (t && t !== "custom") used.set(t, (used.get(t) ?? 0) + 1);
  const hasPhone = used.has("phone");
  const hasName = used.has("fullName") || used.has("firstName");
  const clash = [...used.values()].some((n) => n > 1);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{job.fileName}</h1>
          <p className="text-muted-foreground text-sm">
            {job.sheetName ? `Sheet “${job.sheetName}” · ` : ""}
            {job.totalRows.toLocaleString("en-IN")} rows · uploaded by {job.createdByName}
          </p>
        </div>
        <ImportStatusBadge status={step === "done" ? job.status : step === "run" ? "running" : job.status} />
      </div>

      <ol className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Import steps">
        {(["map", "preview", "run", "done"] as const).map((s, i) => (
          <li
            key={s}
            className={cn(step === s && "text-foreground font-medium")}
            aria-current={step === s ? "step" : undefined}
          >
            {i + 1}. {{ map: "Match columns", preview: "Check", run: "Import", done: "Summary" }[s]}
          </li>
        ))}
      </ol>

      {step === "map" && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Match columns</CardTitle>
              <CardDescription>
                We guessed from the column names (and your last import). Columns you don’t map are kept on the lead as
                extra fields; choose “Ignore” to drop one.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Column in file</TableHead>
                    <TableHead>Examples</TableHead>
                    <TableHead className="min-w-56">Save as</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {job.headers.map((h) => {
                    const t = mapping[h] ?? "";
                    const dup = t && t !== "custom" && (used.get(t) ?? 0) > 1;
                    return (
                      <TableRow key={h}>
                        <TableCell className="font-medium">{h}</TableCell>
                        <TableCell className="text-muted-foreground max-w-60 truncate text-xs">
                          {(samples[h] ?? []).join(" · ") || "—"}
                        </TableCell>
                        <TableCell>
                          <NativeSelect
                            aria-label={`Field for column ${h}`}
                            aria-invalid={dup || undefined}
                            value={t}
                            onChange={(e) => setMapping({ ...mapping, [h]: e.target.value as MappingTarget })}
                          >
                            <option value="custom">Keep as extra field</option>
                            <option value="">Ignore</option>
                            {GROUPS.map((g) => (
                              <optgroup key={g} label={g}>
                                {MAPPING_TARGETS.filter((x) => x.group === g).map((x) => (
                                  <option key={x.key} value={x.key}>
                                    {x.label}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </NativeSelect>
                          {dup && <p className="text-destructive mt-1 text-xs">Used by another column too</p>}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>For rows that leave these blank</CardTitle>
              <CardDescription>A value in the file always wins over these defaults.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <DefaultSelect
                id="d-centre"
                label="Centre"
                hint="Required unless every row has a centre"
                value={defaults.centreId ?? ""}
                options={options.centres}
                onChange={(v) => setDefaults({ ...defaults, centreId: v || null })}
              />
              <DefaultSelect
                id="d-source"
                label="Source"
                value={defaults.sourceId ?? ""}
                options={options.sources}
                onChange={(v) => setDefaults({ ...defaults, sourceId: v || null })}
              />
              <DefaultSelect
                id="d-program"
                label="Program"
                value={defaults.programId ?? ""}
                options={options.programs}
                onChange={(v) => setDefaults({ ...defaults, programId: v || null })}
              />
              <DefaultSelect
                id="d-class"
                label="Class"
                value={defaults.classId ?? ""}
                options={options.classes}
                onChange={(v) => setDefaults({ ...defaults, classId: v || null })}
              />
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <Label htmlFor="d-assignee">Assign new leads to</Label>
                <NativeSelect
                  id="d-assignee"
                  value={defaults.assignee ?? "auto"}
                  onChange={(e) => setDefaults({ ...defaults, assignee: e.target.value })}
                >
                  <option value="auto">Automatically (assignment rules, then round-robin in the centre)</option>
                  <option value="unassigned">Leave unassigned (Admins assign later)</option>
                  <optgroup label="One Caller">
                    {options.callers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                </NativeSelect>
                <p className="text-muted-foreground text-xs">
                  An “Assigned to” column (Caller email or name) overrides this per row.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Phone numbers that are already leads</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {(
                [
                  ["skip", "Skip them", "The existing lead is left exactly as it is."],
                  [
                    "update",
                    "Update the existing lead",
                    "Details from the file replace the lead’s details. Owner, stage and call history don’t change.",
                  ],
                ] as const
              ).map(([value, title, desc]) => (
                <label key={value} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
                  <input
                    type="radio"
                    name="dup"
                    className="mt-1"
                    checked={duplicateMode === value}
                    onChange={() => setDuplicateMode(value)}
                  />
                  <span>
                    <span className="block text-sm font-medium">{title}</span>
                    <span className="text-muted-foreground text-xs">{desc}</span>
                  </span>
                </label>
              ))}
            </CardContent>
          </Card>

          {(!hasPhone || !hasName || clash) && (
            <Alert variant="destructive">
              <AlertTriangle aria-hidden />
              <AlertTitle>Before you continue</AlertTitle>
              <AlertDescription>
                {!hasPhone && <div>Choose the column with the phone number.</div>}
                {!hasName && <div>Choose the column with the student’s name (or first name).</div>}
                {clash && <div>Two columns are saved into the same field.</div>}
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap justify-between gap-2">
            <Button variant="ghost" onClick={cancel}>
              Cancel import
            </Button>
            <Button size="lg" disabled={busy || !hasPhone || !hasName || clash} onClick={() => toPreview()}>
              {busy && <Loader2 className="animate-spin" aria-hidden />} Check the file
            </Button>
          </div>
        </>
      )}

      {step === "preview" && preview && (
        <PreviewStep
          preview={preview}
          duplicateMode={duplicateMode}
          valueMapping={valueMapping}
          refOptions={refOptions}
          busy={busy}
          onBack={() => setStep("map")}
          onApplyValues={(vm) => {
            setValueMapping(vm);
            void toPreview(vm);
          }}
          onStart={runLoop}
          onCancel={cancel}
        />
      )}

      {step === "run" && (
        <Card>
          <CardHeader>
            <CardTitle>{paused ? "Import paused" : "Importing…"}</CardTitle>
            <CardDescription>
              {paused
                ? "Nothing is lost. Press Resume to continue where it stopped."
                : "Keep this page open. If it closes, open this import again to continue."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <ProgressBar
              value={progress?.processedRows ?? job.processedRows}
              max={progress?.totalRows ?? job.totalRows}
            />
            <Counts p={progress ?? job} />
            <div className="flex gap-2">
              {paused ? (
                <Button onClick={runLoop}>Resume</Button>
              ) : (
                <Button variant="outline" onClick={() => (stopRef.current = true)}>
                  Pause
                </Button>
              )}
              <Button variant="ghost" onClick={cancel}>
                Cancel import
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === "done" && <DoneStep job={job} progress={progress} />}
    </div>
  );
}

function DefaultSelect({
  id,
  label,
  hint,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  options: Opt[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">— None —</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </NativeSelect>
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

const STATUS_TEXT: Record<ImportPreview["rows"][number]["status"], string> = {
  new: "New lead",
  duplicate: "Already a lead",
  duplicate_in_file: "Repeated in file",
  error: "Error",
};

function PreviewStep({
  preview,
  duplicateMode,
  valueMapping,
  refOptions,
  busy,
  onBack,
  onApplyValues,
  onStart,
  onCancel,
}: {
  preview: ImportPreview;
  duplicateMode: "skip" | "update";
  valueMapping: ValueMapping;
  refOptions: Record<RefTarget, Opt[]>;
  busy: boolean;
  onBack: () => void;
  onApplyValues: (vm: ValueMapping) => void;
  onStart: () => void;
  onCancel: () => void;
}) {
  const [choices, setChoices] = useState<Record<string, string>>({});
  const unknown = preview.unknownValues;
  const allChosen = unknown.every((u) => `${u.target}:${u.key}` in choices);

  function apply() {
    const vm: ValueMapping = structuredClone(valueMapping);
    for (const u of unknown) {
      const v = choices[`${u.target}:${u.key}`];
      if (v === undefined) continue;
      vm[u.target] = { ...(vm[u.target] ?? {}), [u.key]: v };
    }
    onApplyValues(vm);
  }

  const willWrite = preview.ready + (duplicateMode === "update" ? preview.duplicates : 0);
  const stats: [string, number, string?][] = [
    ["Rows", preview.total],
    ["New leads", preview.ready, "text-emerald-700 dark:text-emerald-400"],
    [duplicateMode === "update" ? "Will update" : "Already leads (skip)", preview.duplicates],
    ["Repeated in file", preview.duplicatesInFile],
    ["Errors", preview.errors, preview.errors ? "text-destructive" : undefined],
  ];

  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {stats.map(([label, value, cls]) => (
          <div key={label} className="rounded-lg border p-3">
            <div className={cn("text-2xl font-semibold tabular-nums", cls)}>{value.toLocaleString("en-IN")}</div>
            <div className="text-muted-foreground text-xs">{label}</div>
          </div>
        ))}
      </div>

      {unknown.length > 0 && (
        <Card className="border-amber-500/60">
          <CardHeader>
            <CardTitle>Values that don’t match your settings</CardTitle>
            <CardDescription>
              Tell us what each one means, or leave it blank (the default you chose is used). Nothing is imported until
              these are sorted.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {unknown.map((u) => {
              const k = `${u.target}:${u.key}`;
              return (
                <div key={k} className="grid items-center gap-2 sm:grid-cols-[1fr_1fr]">
                  <div className="text-sm">
                    <Badge variant="outline">{REF_LABEL[u.target]}</Badge>{" "}
                    <span className="font-medium">“{u.text}”</span>{" "}
                    <span className="text-muted-foreground text-xs">
                      ({u.count} row{u.count === 1 ? "" : "s"})
                    </span>
                  </div>
                  <NativeSelect
                    aria-label={`${REF_LABEL[u.target]} for “${u.text}”`}
                    value={choices[k] ?? "__"}
                    onChange={(e) => setChoices({ ...choices, [k]: e.target.value })}
                  >
                    <option value="__" disabled>
                      Choose…
                    </option>
                    <option value="">Leave blank</option>
                    {refOptions[u.target].map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              );
            })}
            <div>
              <Button disabled={busy || !allChosen} onClick={apply}>
                {busy && <Loader2 className="animate-spin" aria-hidden />} Save and check again
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Rows</CardTitle>
          <CardDescription>
            Problems first
            {preview.rows.length >= 200 ? " (first 200 shown; the error file after the import lists all)" : ""}, then a
            sample of new leads.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Row</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Result</TableHead>
                <TableHead>Note</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {preview.rows.map((r) => (
                <TableRow key={r.rowNumber} className={cn(r.status === "error" && "bg-destructive/5")}>
                  <TableCell className="tabular-nums">{r.rowNumber}</TableCell>
                  <TableCell>{r.name ?? "—"}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {r.phone ? formatPhone(r.phone) : "—"}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={r.status === "new" ? "secondary" : r.status === "error" ? "destructive" : "outline"}
                    >
                      {STATUS_TEXT[r.status]}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs">{r.message}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="flex flex-wrap justify-between gap-2">
        <div className="flex gap-2">
          <Button variant="outline" onClick={onBack}>
            Back to columns
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            Cancel import
          </Button>
        </div>
        <Button size="lg" disabled={busy || unknown.length > 0} onClick={onStart}>
          Import {willWrite.toLocaleString("en-IN")} lead{willWrite === 1 ? "" : "s"}
        </Button>
      </div>
    </>
  );
}

function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div>
      <div
        className="bg-muted h-3 overflow-hidden rounded-full"
        role="progressbar"
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={max}
      >
        <div className="bg-primary h-full transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      <p className="text-muted-foreground mt-1 text-xs tabular-nums">
        {value.toLocaleString("en-IN")} of {max.toLocaleString("en-IN")} rows ({pct}%)
      </p>
    </div>
  );
}

function Counts({ p }: { p: Pick<RunProgress, "insertedCount" | "updatedCount" | "skippedCount" | "failedCount"> }) {
  const items: [string, number][] = [
    ["Added", p.insertedCount],
    ["Updated", p.updatedCount],
    ["Skipped", p.skippedCount],
    ["Failed", p.failedCount],
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {items.map(([label, n]) => (
        <div key={label} className="rounded-lg border p-3">
          <div className="text-xl font-semibold tabular-nums">{n.toLocaleString("en-IN")}</div>
          <div className="text-muted-foreground text-xs">{label}</div>
        </div>
      ))}
    </div>
  );
}

function DoneStep({ job, progress }: { job: ImportJob; progress: RunProgress | null }) {
  const p = progress ?? job;
  const problems = p.skippedCount + p.failedCount;
  const cancelled = (progress?.status ?? job.status) === "cancelled";
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {!cancelled && <CheckCircle2 className="size-5 text-emerald-600" aria-hidden />}
          {cancelled ? "Import cancelled" : "Import finished"}
        </CardTitle>
        <CardDescription>
          {cancelled
            ? "Leads added before cancelling are kept."
            : "Callers have been notified about the leads assigned to them."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Counts p={p} />
        <div className="flex flex-wrap gap-2">
          {problems > 0 && (
            <Button variant="outline" nativeButton={false} render={<a href={`/api/imports/${job.id}/errors`} />}>
              <Download aria-hidden /> Download skipped & failed rows ({problems.toLocaleString("en-IN")})
            </Button>
          )}
          <Button variant="outline" nativeButton={false} render={<Link href="/leads" />}>
            View leads
          </Button>
          <Button nativeButton={false} render={<Link href="/imports" />}>
            New import
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
