import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Clock, PauseCircle, Settings2 } from "lucide-react";
import { SyncActions, SyncAutoRefresh } from "@/components/sync/sync-actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/guards";
import { fmtDateTime, fmtRelative } from "@/lib/format";
import { requestTime } from "@/lib/request-time";
import { getSyncOverview } from "@/lib/services/sheets-sync";

export const metadata: Metadata = { title: "Sheets sync" };

const ENTITY_LABEL: Record<string, string> = {
  lead: "Lead",
  call: "Call",
  stage_history: "Stage change",
  user: "User",
  note: "Note",
  assignment: "Assignment",
};

export default async function SyncPage() {
  const user = await requireRole("super_admin", "admin");
  const o = await getSyncOverview();
  const { state, counts } = o;
  const now = requestTime();
  const n = (v: number) => v.toLocaleString("en-IN");

  const resyncActive = state.resyncStatus === "queued" || state.resyncStatus === "running";
  const paused = !!(state.pausedUntil && state.pausedUntil.getTime() > now);
  const health: { label: string; tone: "ok" | "warn" | "bad" | "idle"; icon: typeof CheckCircle2 } = !o.configured
    ? { label: "Not set up", tone: "idle", icon: Settings2 }
    : resyncActive
      ? { label: "Rebuilding the spreadsheet", tone: "warn", icon: Clock }
      : paused
        ? { label: "Paused after an error", tone: "bad", icon: PauseCircle }
        : counts.failed > 0
          ? { label: "Working, some changes failed", tone: "warn", icon: AlertTriangle }
          : state.lastSuccessAt
            ? { label: "Working", tone: "ok", icon: CheckCircle2 }
            : { label: "Waiting for the first sync", tone: "warn", icon: Clock };
  const toneClass = {
    ok: "text-emerald-600 dark:text-emerald-400",
    warn: "text-amber-600 dark:text-amber-400",
    bad: "text-destructive",
    idle: "text-muted-foreground",
  }[health.tone];
  const progress = state.resyncProgress;

  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <SyncAutoRefresh busy={o.running || resyncActive || counts.pendingDue > 0} />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Sheets sync</h1>
        <p className="text-muted-foreground text-sm">
          Every lead, call, stage change and user is copied to a Google Sheet within about a minute, as a backup staff
          can read. The app&apos;s database stays the master copy; if Google is down the app keeps working and catches
          up later.
        </p>
      </div>

      {!o.configured && <SetupSteps problem={o.configProblem} email={o.serviceAccountEmail} />}

      {o.configured && (
        <>
          <Card>
            <CardContent className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className={`flex items-center gap-2 text-lg font-semibold ${toneClass}`}>
                  <health.icon className="size-5" aria-hidden />
                  {health.label}
                </div>
                <SyncActions
                  configured={o.configured}
                  failedCount={counts.failed}
                  canResync={user.role === "super_admin"}
                  resyncActive={resyncActive}
                  spreadsheetUrl={o.spreadsheetUrl}
                />
              </div>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label="Last successful sync">
                  {state.lastSuccessAt ? (
                    <span title={fmtDateTime(state.lastSuccessAt)}>{fmtRelative(state.lastSuccessAt, now)}</span>
                  ) : (
                    "Never"
                  )}
                </Stat>
                <Stat label="Waiting to sync">
                  {n(counts.pending)}
                  {counts.oldestPendingAt && counts.pending > 0 && (
                    <span className="text-muted-foreground block text-xs font-normal">
                      oldest {fmtRelative(counts.oldestPendingAt, now)}
                    </span>
                  )}
                </Stat>
                <Stat label="Failed" tone={counts.failed > 0 ? "bad" : undefined}>
                  {n(counts.failed)}
                </Stat>
                <Stat label="Synced in the last 24 h">{n(counts.doneLast24h)}</Stat>
              </dl>
              <p className="text-muted-foreground text-xs">
                Service account: <span className="text-foreground font-mono">{o.serviceAccountEmail}</span>
                {state.lastRunAt && <> · last checked {fmtRelative(state.lastRunAt, now)}</>}
              </p>
            </CardContent>
          </Card>

          {(paused || (state.lastError && counts.failed > 0)) && state.lastError && (
            <Alert variant="destructive">
              <AlertTriangle aria-hidden />
              <AlertTitle>{paused ? "The sync is paused" : "Last error"}</AlertTitle>
              <AlertDescription>
                <p>{state.lastError}</p>
                {paused && state.pausedUntil && (
                  <p>
                    It tries again by itself {fmtRelative(state.pausedUntil, now)} ({n(state.consecutiveFailures)}{" "}
                    failed {state.consecutiveFailures === 1 ? "try" : "tries"} in a row). Fix the problem, then press
                    Sync now.
                  </p>
                )}
              </AlertDescription>
            </Alert>
          )}

          {(resyncActive || state.resyncStatus === "failed" || state.resyncStatus === "done") && (
            <Card size="sm">
              <CardContent className="flex flex-col gap-2 text-sm">
                <div className="font-medium">
                  {state.resyncStatus === "queued" && "Full resync queued — starts within a minute."}
                  {state.resyncStatus === "running" &&
                    `Rebuilding${progress.tab ? ` ${progress.tab.replace("_", " ")}` : ""}… ${
                      progress.total ? `${n(progress.done ?? 0)} of ${n(progress.total)} rows` : ""
                    }`}
                  {state.resyncStatus === "done" &&
                    `Last full resync finished ${fmtRelative(state.resyncFinishedAt, now)}${
                      state.resyncRequestedByName ? ` (started by ${state.resyncRequestedByName})` : ""
                    }.`}
                  {state.resyncStatus === "failed" &&
                    "The last full resync did not finish; it is retried automatically."}
                </div>
                {state.resyncStatus === "running" && progress.total ? (
                  <div className="bg-muted h-2 overflow-hidden rounded-full" aria-hidden>
                    <div
                      className="bg-primary h-full transition-all"
                      style={{ width: `${Math.min(100, ((progress.done ?? 0) / Math.max(progress.total, 1)) * 100)}%` }}
                    />
                  </div>
                ) : null}
                {progress.tabs && Object.keys(progress.tabs).length > 0 && (
                  <p className="text-muted-foreground text-xs">
                    {Object.entries(progress.tabs)
                      .map(([t, c]) => `${t.replace("_", " ")}: ${n(c)} rows`)
                      .join(" · ")}
                  </p>
                )}
                {state.resyncStatus === "failed" && state.resyncError && (
                  <p className="text-destructive text-xs">{state.resyncError}</p>
                )}
              </CardContent>
            </Card>
          )}
        </>
      )}

      {o.failed.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">Failed changes</h2>
          <p className="text-muted-foreground text-sm">
            These were tried 8 times. Fix the cause shown, then press Retry failed. A Full resync also covers them.
          </p>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>What</TableHead>
                  <TableHead>Record</TableHead>
                  <TableHead>Error</TableHead>
                  <TableHead>When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {o.failed.map((f) => (
                  <TableRow key={f.id}>
                    <TableCell>
                      <Badge variant="outline">{ENTITY_LABEL[f.entityType] ?? f.entityType}</Badge>
                    </TableCell>
                    <TableCell className="max-w-48 truncate">
                      {f.leadId ? (
                        <Link href={`/leads/${f.leadId}`} className="text-primary hover:underline">
                          {f.label ?? "Lead"}
                        </Link>
                      ) : (
                        (f.label ?? "—")
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground max-w-96 text-xs whitespace-normal">
                      {f.lastError ?? "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                      {fmtDateTime(f.updatedAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}

      <details className="text-muted-foreground rounded-lg border p-3 text-sm">
        <summary className="text-foreground cursor-pointer font-medium">How the spreadsheet is laid out</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            <b>Leads</b>: one row per lead, updated in place whenever the lead changes (stage, owner, status, follow-up,
            details).
          </li>
          <li>
            <b>Calls</b> and <b>Stage_History</b>: a new row for every call and every stage change; rows are never
            changed.
          </li>
          <li>
            <b>Users</b>: everyone with a login, their role, centres and whether they are active.
          </li>
          <li>
            Times are Indian time (YYYY-MM-DD HH:mm). The &quot;(ISO)&quot; columns hold the exact UTC time for other
            tools.
          </li>
          <li>
            Don&apos;t sort, insert or delete rows in these four tabs — use <b>Data → Create a filter view</b> instead,
            or copy the data to another tab. If rows do get moved, the app notices and finds each lead&apos;s row again.
          </li>
          <li>
            Renamed centres, stages or statuses show on old rows after the lead next changes, or after a Full resync.
          </li>
        </ul>
      </details>
    </div>
  );
}

function Stat({ label, tone, children }: { label: string; tone?: "bad"; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border p-3">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className={`text-lg font-semibold tabular-nums ${tone === "bad" ? "text-destructive" : ""}`}>{children}</dd>
    </div>
  );
}

function SetupSteps({ problem, email }: { problem: { reason: string; message: string } | null; email: string | null }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 text-sm">
        {problem?.reason === "bad_key" ? (
          <Alert variant="destructive">
            <AlertTriangle aria-hidden />
            <AlertTitle>The service account key can&apos;t be read</AlertTitle>
            <AlertDescription>{problem.message}</AlertDescription>
          </Alert>
        ) : (
          <p className="font-medium">
            The Google Sheets backup isn&apos;t set up yet. Changes are queued and will be copied once it is.
          </p>
        )}
        <ol className="text-muted-foreground list-decimal space-y-1.5 pl-5">
          <li>
            In Google Cloud Console, create (or pick) a project and enable the <b>Google Sheets API</b>.
          </li>
          <li>
            Create a <b>service account</b> (IAM &amp; Admin → Service accounts), open it → Keys → Add key → JSON. A
            .json file downloads.
          </li>
          <li>
            Turn the file into one line of base64 on the server:{" "}
            <code className="bg-muted rounded px-1">base64 -w0 key.json</code> (Mac:{" "}
            <code className="bg-muted rounded px-1">base64 -i key.json</code>) and put it in{" "}
            <code className="bg-muted rounded px-1">GOOGLE_SERVICE_ACCOUNT_JSON_BASE64</code>.
          </li>
          <li>
            Create an empty Google Sheet and <b>Share</b> it with the service account&apos;s email
            {email ? (
              <>
                {" "}
                (<span className="text-foreground font-mono">{email}</span>)
              </>
            ) : (
              " (client_email in the .json file)"
            )}{" "}
            as an <b>Editor</b>.
          </li>
          <li>
            Copy the sheet&apos;s ID from its address (…/spreadsheets/d/<b>THIS-PART</b>/edit) into{" "}
            <code className="bg-muted rounded px-1">GOOGLE_SHEETS_SPREADSHEET_ID</code>, then restart the app. The tabs
            are created and filled automatically within a minute or two.
          </li>
        </ol>
      </CardContent>
    </Card>
  );
}
