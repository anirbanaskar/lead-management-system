"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Ban, Pause, Play } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import type { CampaignStatus, WaCampaignRow } from "@/lib/db/queries/wa-campaigns";
import { fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

export const CAMPAIGN_STATUS: Record<CampaignStatus, { label: string; className: string }> = {
  draft: { label: "Draft", className: "bg-muted text-muted-foreground" },
  scheduled: { label: "Scheduled", className: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" },
  sending: { label: "Sending", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  paused: { label: "Paused", className: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300" },
  done: { label: "Sent", className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  cancelled: { label: "Cancelled", className: "bg-muted text-muted-foreground" },
};

export function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  const s = CAMPAIGN_STATUS[status];
  return <Badge className={cn("border-transparent", s.className)}>{s.label}</Badge>;
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

/** Live progress of a launched campaign, with pause / resume / cancel. */
export function CampaignStatusView({
  c,
  canControl,
  canResume,
}: {
  c: WaCampaignRow;
  canControl: boolean;
  canResume: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const live = c.status === "sending" || c.status === "scheduled";

  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [live, router]);

  async function act(action: "pause" | "resume" | "cancel") {
    if (action === "cancel" && !window.confirm("Cancel this campaign? Messages not sent yet won't be sent.")) return;
    setBusy(true);
    try {
      await apiFetch(`/api/whatsapp/campaigns/${c.id}/action`, { json: { action } });
      toast.success(action === "pause" ? "Paused" : action === "resume" ? "Resumed" : "Cancelled");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not do that.");
    } finally {
      setBusy(false);
    }
  }

  const k = c.counts;
  const attempted = k.sent + k.failed;
  const toSend = k.total - k.skipped - k.cancelled;
  const done = attempted;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <CampaignStatusBadge status={c.status} />
        {c.status === "scheduled" && <span>Starts {fmtDateTime(c.scheduledAt)} IST</span>}
        {c.startedAt && <span className="text-muted-foreground">Started {fmtDateTime(c.startedAt)}</span>}
        {c.finishedAt && <span className="text-muted-foreground">Finished {fmtDateTime(c.finishedAt)}</span>}
        {canControl && (
          <div className="ml-auto flex gap-2">
            {(c.status === "sending" || c.status === "scheduled") && (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => act("pause")}>
                <Pause aria-hidden /> Pause
              </Button>
            )}
            {c.status === "paused" && canResume && (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => act("resume")}>
                <Play aria-hidden /> Resume
              </Button>
            )}
            {(c.status === "sending" || c.status === "scheduled" || c.status === "paused") && (
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive"
                disabled={busy}
                onClick={() => act("cancel")}
              >
                <Ban aria-hidden /> Cancel
              </Button>
            )}
          </div>
        )}
      </div>
      {c.pausedReason && c.status === "paused" && (
        <p className="rounded-md border border-orange-300 bg-orange-50 p-3 text-sm text-orange-900 dark:border-orange-900 dark:bg-orange-950 dark:text-orange-200">
          {c.pausedReason}
        </p>
      )}

      {k.total > 0 && (
        <>
          <div className="flex flex-col gap-1">
            <div
              className="bg-muted h-2 overflow-hidden rounded-full"
              role="progressbar"
              aria-valuenow={done}
              aria-valuemax={toSend}
              aria-label="Sent so far"
            >
              <div
                className="bg-primary h-full transition-all"
                style={{ width: toSend ? `${(done / toSend) * 100}%` : "0%" }}
              />
            </div>
            <span className="text-muted-foreground text-xs">
              {done.toLocaleString("en-IN")} of {toSend.toLocaleString("en-IN")} processed
              {k.queued > 0 &&
                c.status === "sending" &&
                ` · ${k.queued.toLocaleString("en-IN")} waiting (daily limits apply)`}
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
            {[
              ["Sent", k.sent, null],
              ["Delivered", k.delivered, pct(k.delivered, k.sent)],
              ["Read", k.read, pct(k.read, k.delivered)],
              ["Failed", k.failed, pct(k.failed, attempted)],
              ["Replied", k.replied, pct(k.replied, k.sent)],
              ["Opted out", k.optedOut, null],
              ["Skipped", k.skipped, null],
              ["Waiting", k.queued, null],
            ].map(([label, n, sub]) => (
              <div key={label as string} className="rounded-lg border p-3">
                <dt className="text-muted-foreground text-xs">{label}</dt>
                <dd className="text-xl font-semibold tabular-nums">
                  {(n as number).toLocaleString("en-IN")}
                  {sub && <span className="text-muted-foreground ml-1 text-xs font-normal">{sub}</span>}
                </dd>
              </div>
            ))}
          </dl>
          {c.costRate !== null && (
            <p className="text-muted-foreground text-xs">
              Estimated cost so far: ₹{(k.delivered * c.costRate).toLocaleString("en-IN", { maximumFractionDigits: 2 })}{" "}
              ({k.delivered.toLocaleString("en-IN")} delivered × ₹{c.costRate}). Meta&apos;s invoice is final.
            </p>
          )}
        </>
      )}
    </div>
  );
}
