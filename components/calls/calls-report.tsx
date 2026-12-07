"use client";

import Link from "next/link";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { ExportMenu, exportUrl } from "@/components/exports/export-menu";
import { ColorBadge } from "@/components/leads/badges";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useUrlState } from "@/lib/client/use-url-state";
import type { CallReportRow, CallReportSummary } from "@/lib/db/queries/calls-report";
import { formatPhone } from "@/lib/domain/phone";
import { fmtDateTime, istToday } from "@/lib/format";
import { cn } from "@/lib/utils";

const FILTER_KEYS = ["from", "to", "by", "centre", "status", "connected"] as const;

/** IST calendar maths on "YYYY-MM-DD" strings. */
function shift(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function presets(): { label: string; from: string; to: string }[] {
  const today = istToday();
  const monthStart = `${today.slice(0, 8)}01`;
  const lastMonthEnd = shift(monthStart, -1);
  return [
    { label: "Today", from: today, to: today },
    { label: "Yesterday", from: shift(today, -1), to: shift(today, -1) },
    { label: "Last 7 days", from: shift(today, -6), to: today },
    { label: "This month", from: monthStart, to: today },
    { label: "Last month", from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd },
  ];
}

export function fmtDuration(seconds: number | null, approx: boolean): string {
  if (seconds === null) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${approx ? "~" : ""}${m ? `${m}m ` : ""}${String(s).padStart(m ? 2 : 1, "0")}s`;
}

export function CallsReport({
  rows,
  summary,
  range,
  page,
  pageSize,
  callers,
  centres,
  statuses,
}: {
  rows: CallReportRow[];
  summary: CallReportSummary;
  range: { from: string; to: string };
  page: number;
  pageSize: number;
  callers: { id: string; name: string; isActive: boolean }[];
  centres: { id: string; name: string }[];
  statuses: { id: string; name: string }[];
}) {
  const { params, update, pending } = useUrlState();
  const get = (k: string) => params.get(k) ?? "";
  const pages = Math.max(1, Math.ceil(summary.calls / pageSize));
  const active = FILTER_KEYS.some((k) => params.get(k));
  const rate = summary.calls ? Math.round((summary.connected / summary.calls) * 100) : 0;

  const select = (key: string, label: string, options: { id: string; name: string }[]) => {
    const value = get(key);
    const multi = value.includes(",");
    return (
      <div className="flex min-w-40 flex-1 flex-col gap-1">
        <Label htmlFor={`cf-${key}`} className="text-muted-foreground text-xs">
          {label}
        </Label>
        <NativeSelect
          id={`cf-${key}`}
          value={multi ? "__multi" : value}
          onChange={(e) => update({ [key]: e.target.value || null })}
        >
          <option value="">All</option>
          {multi && <option value="__multi">Several selected</option>}
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </NativeSelect>
      </div>
    );
  };

  return (
    <div className={cn("flex flex-col gap-4", pending && "opacity-70")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Calls</h1>
          <p className="text-muted-foreground text-sm">
            Every logged call, newest first. Times are IST. Calls can&apos;t be edited or deleted.
          </p>
        </div>
        {summary.calls > 0 && (
          <ExportMenu
            href={(format) => exportUrl("/api/calls/export", params, format, range)}
            hint={`${summary.calls.toLocaleString("en-IN")} call${summary.calls === 1 ? "" : "s"}, ${range.from} to ${range.to}`}
          />
        )}
      </div>

      <section aria-label="Filters" className="flex flex-col gap-3 rounded-lg border p-3">
        <div className="flex flex-wrap gap-2">
          {presets().map((p) => (
            <Button
              key={p.label}
              size="sm"
              variant={range.from === p.from && range.to === p.to ? "secondary" : "outline"}
              onClick={() => update({ from: p.from, to: p.to })}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="cf-from" className="text-muted-foreground text-xs">
              From
            </Label>
            <Input
              id="cf-from"
              type="date"
              className="w-40"
              value={range.from}
              max={range.to}
              onChange={(e) => e.target.value && update({ from: e.target.value, to: range.to })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cf-to" className="text-muted-foreground text-xs">
              To
            </Label>
            <Input
              id="cf-to"
              type="date"
              className="w-40"
              value={range.to}
              min={range.from}
              onChange={(e) => e.target.value && update({ from: range.from, to: e.target.value })}
            />
          </div>
          {select(
            "by",
            "Caller",
            callers.map((c) => ({ id: c.id, name: c.isActive ? c.name : `${c.name} (inactive)` })),
          )}
          {centres.length > 1 && select("centre", "Centre", centres)}
          {select("status", "Status", statuses)}
          <div className="flex min-w-32 flex-col gap-1">
            <Label htmlFor="cf-connected" className="text-muted-foreground text-xs">
              Connected
            </Label>
            <NativeSelect
              id="cf-connected"
              value={get("connected")}
              onChange={(e) => update({ connected: e.target.value || null })}
            >
              <option value="">All</option>
              <option value="yes">Connected</option>
              <option value="no">Not connected</option>
            </NativeSelect>
          </div>
          {active && (
            <Button
              variant="ghost"
              onClick={() => update(Object.fromEntries(FILTER_KEYS.map((k) => [k, null])))}
              className="ml-auto"
            >
              <X aria-hidden /> Reset
            </Button>
          )}
        </div>
      </section>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Calls", summary.calls.toLocaleString("en-IN")],
          ["Connected", `${summary.connected.toLocaleString("en-IN")} (${rate}%)`],
          ["Leads called", summary.leads.toLocaleString("en-IN")],
          ["Callers", summary.callers.toLocaleString("en-IN")],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg border p-3">
            <dt className="text-muted-foreground text-xs">{k}</dt>
            <dd className="text-xl font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      {rows.length === 0 ? (
        <div className="text-muted-foreground rounded-lg border p-10 text-center text-sm">
          No calls in this period{active ? " with these filters" : ""}.
        </div>
      ) : (
        <>
          <div className="hidden rounded-lg border md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Called (IST) · Caller</TableHead>
                  <TableHead>Lead · Remarks</TableHead>
                  <TableHead>Status · Duration</TableHead>
                  <TableHead className="hidden 2xl:table-cell">Remarks</TableHead>
                  <TableHead className="hidden 2xl:table-cell">Stage</TableHead>
                  <TableHead className="hidden 2xl:table-cell">Next follow-up</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">
                      {fmtDateTime(r.calledAt)}
                      <div className="text-muted-foreground text-xs">{r.callerName}</div>
                    </TableCell>
                    <TableCell>
                      <Link href={`/leads/${r.leadId}`} className="font-medium hover:underline">
                        {r.leadName}
                      </Link>
                      <div className="text-muted-foreground text-xs">
                        {formatPhone(r.phone)}
                        {r.centreName && ` · ${r.centreName}`}
                      </div>
                      <p className="mt-1 line-clamp-2 max-w-md text-sm 2xl:hidden" title={r.remarks}>
                        {r.remarks}
                      </p>
                    </TableCell>
                    <TableCell className="max-w-44">
                      <ColorBadge color={r.statusColor}>{r.statusName}</ColorBadge>
                      <div className="text-muted-foreground mt-0.5 text-xs tabular-nums">
                        {r.durationSeconds === null
                          ? r.isConnected
                            ? "—"
                            : "Not connected"
                          : `${fmtDuration(r.durationSeconds, r.durationApprox)}${r.isConnected ? "" : " · not connected"}`}
                      </div>
                    </TableCell>
                    <TableCell className="hidden min-w-48 2xl:table-cell">
                      <p className="line-clamp-2 text-sm" title={r.remarks}>
                        {r.remarks}
                      </p>
                    </TableCell>
                    <TableCell className="hidden text-xs whitespace-nowrap 2xl:table-cell">
                      {r.stageBefore && r.stageAfter && r.stageBefore !== r.stageAfter
                        ? `${r.stageBefore} → ${r.stageAfter}`
                        : (r.stageAfter ?? "—")}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap 2xl:table-cell">
                      {r.nextFollowUpAt ? fmtDateTime(r.nextFollowUpAt) : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <ul className="flex flex-col gap-2 md:hidden">
            {rows.map((r) => (
              <li key={r.id} className="rounded-lg border p-3">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/leads/${r.leadId}`} className="font-medium hover:underline">
                    {r.leadName}
                  </Link>
                  <ColorBadge color={r.statusColor}>{r.statusName}</ColorBadge>
                </div>
                <div className="text-muted-foreground mt-0.5 text-xs">
                  {fmtDateTime(r.calledAt)} · {r.callerName} · {fmtDuration(r.durationSeconds, r.durationApprox)}
                </div>
                <p className="mt-1 line-clamp-3 text-sm">{r.remarks}</p>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>
          {summary.calls === 0
            ? "0 calls"
            : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, summary.calls)} of ${summary.calls.toLocaleString("en-IN")} calls`}
        </span>
        <div className="flex items-center gap-2">
          <NativeSelect
            aria-label="Rows per page"
            className="w-24"
            value={String(pageSize)}
            onChange={(e) => update({ pageSize: e.target.value })}
          >
            <option value="50">50</option>
            <option value="100">100</option>
          </NativeSelect>
          <Button
            variant="outline"
            size="icon"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => update({ page: String(page - 1) })}
          >
            <ChevronLeft />
          </Button>
          <span>
            {page} / {pages}
          </span>
          <Button
            variant="outline"
            size="icon"
            aria-label="Next page"
            disabled={page >= pages}
            onClick={() => update({ page: String(page + 1) })}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
    </div>
  );
}
