"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, Loader2, Lock, Plus } from "lucide-react";
import { toast } from "sonner";
import { FollowUpPicker } from "@/components/calls/follow-up-picker";
import type { PendingCall } from "@/components/calls/pending-calls-store";
import { StatusPicker } from "@/components/calls/status-picker";
import { fieldErrorsOf } from "@/components/forms/field";
import { ColorBadge } from "@/components/leads/badges";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import type { LeadDetail } from "@/lib/db/queries/leads";
import type { Lookups, StageOption, StatusOption } from "@/lib/db/queries/taxonomy";
import { formatPhone } from "@/lib/domain/phone";
import { decideStageAfterCall, type StageRef } from "@/lib/domain/stage-rules";
import { STATUS_CATEGORIES, STATUS_CATEGORY_LABEL, type StatusCategory } from "@/lib/taxonomy";
import { cn } from "@/lib/utils";
import { REMARKS_MIN } from "@/lib/validation/calls";

// Lookups rarely change: fetch once per page load, refetch after adding a status.
let lookupsCache: Promise<Lookups> | null = null;
const getLookups = (fresh = false) => {
  if (fresh || !lookupsCache) lookupsCache = apiFetch<Lookups>("/api/lookups");
  return lookupsCache;
};

const toRef = (s: StageOption): StageRef => ({ id: s.id, kind: s.kind, sortOrder: s.sortOrder, code: s.code });

function fmtDuration(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

export function LogCallSheet({
  call,
  isAdmin,
  canAddStatus,
  escalationAttempts,
  forwardOnly = true,
  onClose,
  onLogged,
}: {
  call: PendingCall;
  isAdmin: boolean;
  canAddStatus: boolean;
  escalationAttempts: number;
  forwardOnly?: boolean;
  onClose: () => void;
  onLogged: () => void;
}) {
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [lookups, setLookups] = useState<Lookups | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [statusId, setStatusId] = useState<string | null>(null);
  // On phones the remarks box sits below ~30 status tiles; bring it into view once a status is chosen.
  const pickStatus = (id: string) => {
    setStatusId(id);
    requestAnimationFrame(() =>
      document.getElementById("lc-remarks")?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
  };
  const [remarks, setRemarks] = useState("");
  const [followUp, setFollowUp] = useState<Date | null>(null);
  const [stageOverride, setStageOverride] = useState("");
  const [priority, setPriority] = useState<"hot" | "warm" | "cold" | null>(null);
  const [details, setDetails] = useState<{ centreId?: string; classId?: string; programId?: string }>({});
  const [showMore, setShowMore] = useState(false);
  const [addingStatus, setAddingStatus] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([apiFetch<{ lead: LeadDetail }>(`/api/leads/${call.lead.id}`), getLookups()])
      .then(([l, lk]) => {
        if (cancelled) return;
        setLead(l.lead);
        setLookups(lk);
      })
      .catch((err) => !cancelled && setLoadError(err instanceof ApiError ? err.message : "Could not load the lead."));
    return () => {
      cancelled = true;
    };
  }, [call.lead.id]);

  const status: StatusOption | undefined = lookups?.statuses.find((s) => s.id === statusId);
  const durationSeconds =
    call.dialled && call.returnedAt ? Math.min(4 * 3600, Math.round((call.returnedAt - call.startedAt) / 1000)) : null;

  // Live preview of where the lead will land (same rule the server applies).
  const stagePreview = useMemo(() => {
    if (!lead || !lookups || !status) return null;
    const byId = (id: string | null) => lookups.stages.find((s) => s.id === id);
    const current = byId(lead.stageId);
    if (!current) return null;
    const mapped = byId(status.mapsToStageId);
    const contacted = lookups.stages.find((s) => s.code === "contacted");
    const override = stageOverride ? byId(stageOverride) : undefined;
    const target = decideStageAfterCall({
      current: toRef(current),
      mapped: mapped ? toRef(mapped) : null,
      contacted: contacted ? toRef(contacted) : null,
      isConnected: status.countsAsConnected,
      isTerminal: status.isTerminal,
      forwardOnly,
      override: override ? toRef(override) : null,
    });
    return { from: current, to: byId(target.id) ?? current };
  }, [lead, lookups, status, stageOverride, forwardOnly]);

  const attempt = (lead?.consecutiveNotConnected ?? 0) + 1;
  const closedStatus = lookups?.statuses.find((s) => s.code === "not_reachable_closed");
  const showEscalation =
    status?.category === "not_connected" && !status.isTerminal && attempt >= escalationAttempts && !!closedStatus;

  const remarksOk = remarks.trim().length >= REMARKS_MIN;
  const followUpOk = !status?.requiresFollowUp || !!followUp;
  const canSave = !!status && remarksOk && followUpOk && !saving;

  async function save() {
    if (!status) {
      setErrors({ statusId: "Pick a status" });
      return;
    }
    setSaving(true);
    setErrors({});
    try {
      const res = await apiFetch<{ duplicate: boolean; stageChanged: boolean; closed: boolean }>("/api/calls", {
        json: {
          leadId: call.lead.id,
          clientCallId: call.clientCallId,
          calledAt: new Date(call.startedAt).toISOString(),
          durationSeconds,
          durationIsApproximate: true,
          sourceOfLog: "manual",
          statusId: status.id,
          remarks,
          nextFollowUpAt: status.isTerminal || !followUp ? null : followUp.toISOString(),
          stageId: isAdmin && stageOverride ? stageOverride : null,
          priority,
          details: Object.keys(details).length ? details : undefined,
        },
      });
      const extra = res.closed
        ? " · lead closed"
        : res.stageChanged && stagePreview
          ? ` · now ${stagePreview.to.name}`
          : "";
      toast.success(`Call logged: ${status.name}${extra}`);
      onLogged();
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(fieldErrorsOf(err.details));
        toast.error(err.message);
      } else toast.error("Could not save. Your entries are kept: try again.");
      setSaving(false);
    }
  }

  return (
    <Sheet open onOpenChange={(o) => !o && !saving && onClose()}>
      <SheetContent
        side="right"
        className="gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        <SheetHeader className="bg-background sticky top-0 z-10 border-b">
          <SheetTitle>Log this call</SheetTitle>
          <SheetDescription className="flex flex-wrap items-center gap-x-2">
            <span className="text-foreground font-medium">{call.lead.fullName}</span>
            <span>{formatPhone(call.lead.phone)}</span>
            {lead && <ColorBadge color={lead.stageColor}>{lead.stageName}</ColorBadge>}
            {durationSeconds !== null && <span>· ~{fmtDuration(durationSeconds)} (approx.)</span>}
            {!call.dialled && <span>· logged without dialling</span>}
          </SheetDescription>
        </SheetHeader>

        {loadError ? (
          <p className="text-destructive p-4 text-sm">{loadError}</p>
        ) : !lead || !lookups ? (
          <div className="text-muted-foreground flex items-center gap-2 p-6 text-sm">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Loading…
          </div>
        ) : (
          <div className="flex flex-col gap-6 p-4">
            {/* 1. Status */}
            <section aria-labelledby="lc-status" className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h3 id="lc-status" className="text-sm font-semibold">
                  What happened? <span className="text-destructive">*</span>
                </h3>
                {isAdmin && canAddStatus && !addingStatus && (
                  <Button variant="ghost" size="sm" onClick={() => setAddingStatus(true)}>
                    <Plus aria-hidden /> Add new status
                  </Button>
                )}
              </div>
              {errors.statusId && <p className="text-destructive text-xs">{errors.statusId}</p>}
              {addingStatus && (
                <AddStatusInline
                  onCancel={() => setAddingStatus(false)}
                  onAdded={async (id) => {
                    setLookups(await getLookups(true));
                    setStatusId(id);
                    setAddingStatus(false);
                  }}
                />
              )}
              <StatusPicker
                statuses={lookups.statuses}
                value={statusId}
                onChange={pickStatus}
                invalid={!!errors.statusId}
              />
              {showEscalation && closedStatus && (
                <div className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
                  <div>
                    <p>
                      This is attempt <strong>#{attempt}</strong> in a row without connecting.
                    </p>
                    <button
                      type="button"
                      className="text-primary text-xs font-medium underline"
                      onClick={() => pickStatus(closedStatus.id)}
                    >
                      Mark “{closedStatus.name}” instead
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* 2. Remarks */}
            <section className="flex flex-col gap-1.5">
              <Label htmlFor="lc-remarks">
                Remarks <span className="text-destructive">*</span>
              </Label>
              <Textarea
                id="lc-remarks"
                rows={3}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="What did they say? Anything the next person should know?"
                aria-invalid={!!errors.remarks}
              />
              <p className={cn("text-xs", errors.remarks ? "text-destructive" : "text-muted-foreground")}>
                {errors.remarks ??
                  (remarksOk ? `${remarks.trim().length} characters` : `At least ${REMARKS_MIN} characters`)}
              </p>
            </section>

            {/* 3. Follow-up (hidden for statuses that close the lead) */}
            {status && !status.isTerminal && (
              <section className="flex flex-col gap-1.5">
                <Label htmlFor="lc-followup">
                  Next follow-up {status.requiresFollowUp ? <span className="text-destructive">*</span> : "(optional)"}
                </Label>
                <FollowUpPicker
                  id="lc-followup"
                  value={followUp}
                  onChange={setFollowUp}
                  invalid={!!errors.nextFollowUpAt}
                />
                {errors.nextFollowUpAt && <p className="text-destructive text-xs">{errors.nextFollowUpAt}</p>}
              </section>
            )}
            {status?.isTerminal && (
              <p className="bg-muted/60 flex items-center gap-2 rounded-lg p-3 text-sm">
                <Lock className="size-4 shrink-0" aria-hidden /> “{status.name}” closes this lead. It leaves the calling
                queue but stays in reports and can be reopened.
              </p>
            )}

            {/* 4. Stage */}
            {stagePreview && (
              <section className="flex flex-col gap-1.5">
                <span className="text-sm font-semibold">Stage</span>
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <ColorBadge color={stagePreview.from.color}>{stagePreview.from.name}</ColorBadge>
                  {stagePreview.to.id !== stagePreview.from.id ? (
                    <>
                      → <ColorBadge color={stagePreview.to.color}>{stagePreview.to.name}</ColorBadge>
                    </>
                  ) : (
                    <span className="text-muted-foreground">stays</span>
                  )}
                </p>
                {isAdmin && (
                  <NativeSelect
                    aria-label="Set stage manually"
                    value={stageOverride}
                    onChange={(e) => setStageOverride(e.target.value)}
                    className="max-w-xs"
                  >
                    <option value="">Automatic (from status)</option>
                    {lookups.stages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </section>
            )}

            {/* 5. Optional details */}
            <section className="flex flex-col gap-3">
              <button
                type="button"
                className="text-muted-foreground flex items-center gap-1 text-sm font-medium"
                aria-expanded={showMore}
                onClick={() => setShowMore((v) => !v)}
              >
                <ChevronDown className={cn("size-4 transition-transform", showMore && "rotate-180")} aria-hidden />
                Priority and course details
              </button>
              {showMore && (
                <div className="flex flex-col gap-3">
                  <div className="flex gap-2" role="group" aria-label="Priority">
                    {(["hot", "warm", "cold"] as const).map((p) => {
                      const on = (priority ?? lead.priority) === p;
                      return (
                        <button
                          key={p}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setPriority(p)}
                          className={cn(
                            "h-10 flex-1 rounded-lg border text-sm capitalize",
                            on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
                          )}
                        >
                          {p}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {(
                      [
                        ["centreId", "Centre", lookups.centres, lead.centreId],
                        ["programId", "Program", lookups.programs, lead.programId],
                        ["classId", "Class", lookups.classes, lead.classId],
                      ] as const
                    ).map(([key, label, options, current]) => (
                      <div key={key} className="flex flex-col gap-1">
                        <Label htmlFor={`lc-${key}`} className="text-xs">
                          {label}
                        </Label>
                        <NativeSelect
                          id={`lc-${key}`}
                          value={details[key] ?? current ?? ""}
                          onChange={(e) => setDetails((d) => ({ ...d, [key]: e.target.value }))}
                        >
                          {key !== "centreId" && <option value="">—</option>}
                          {options.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name}
                            </option>
                          ))}
                        </NativeSelect>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        )}

        <SheetFooter className="bg-background sticky bottom-0 flex-row gap-2 border-t pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button size="lg" className="h-12 flex-1 text-base" disabled={!canSave} onClick={save}>
            {saving && <Loader2 className="animate-spin" aria-hidden />}
            Save call
          </Button>
          <Button size="lg" variant="outline" className="h-12" disabled={saving} onClick={onClose}>
            Later
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

const CATEGORY_DEFAULTS: Record<StatusCategory, { color: string; requiresFollowUp: boolean; isTerminal: boolean }> = {
  positive: { color: "#16a34a", requiresFollowUp: true, isTerminal: false },
  neutral: { color: "#f59e0b", requiresFollowUp: true, isTerminal: false },
  not_connected: { color: "#94a3b8", requiresFollowUp: true, isTerminal: false },
  negative: { color: "#dc2626", requiresFollowUp: false, isTerminal: true },
  invalid: { color: "#7c3aed", requiresFollowUp: false, isTerminal: true },
};

/** Admins: add a missing status without leaving the call. */
function AddStatusInline({ onCancel, onAdded }: { onCancel: () => void; onAdded: (id: string) => void }) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<StatusCategory>("neutral");
  const [closes, setCloses] = useState(CATEGORY_DEFAULTS.neutral.isTerminal);
  const [busy, setBusy] = useState(false);

  async function add() {
    setBusy(true);
    try {
      const d = CATEGORY_DEFAULTS[category];
      const res = await apiFetch<{ row: { id: string } }>("/api/settings/call-statuses", {
        json: {
          name,
          category,
          color: d.color,
          isTerminal: closes,
          requiresFollowUp: !closes,
          countsAsConnected: category !== "not_connected" && category !== "invalid",
        },
      });
      toast.success(`Status “${name}” added`);
      onAdded(res.row.id);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not add the status.");
      setBusy(false);
    }
  }

  return (
    <div className="bg-muted/40 flex flex-col gap-3 rounded-lg border p-3">
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="New status name"
        aria-label="New status name"
        autoFocus
      />
      <div className="flex flex-wrap items-center gap-3">
        <NativeSelect
          aria-label="Category"
          value={category}
          onChange={(e) => {
            const c = e.target.value as StatusCategory;
            setCategory(c);
            setCloses(CATEGORY_DEFAULTS[c].isTerminal);
          }}
          className="w-44"
        >
          {STATUS_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {STATUS_CATEGORY_LABEL[c]}
            </option>
          ))}
        </NativeSelect>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={closes} onCheckedChange={setCloses} /> Closes the lead
        </label>
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={add} disabled={busy || name.trim().length < 2}>
          Add status
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
