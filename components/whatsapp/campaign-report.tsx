import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FilterChips, Pager, SearchBox } from "@/components/whatsapp/list-bits";
import { ReportExport } from "@/components/whatsapp/report-export";
import type { CampaignCounts } from "@/lib/db/queries/wa-campaigns";
import type { ReportRow } from "@/lib/db/queries/wa-reports";
import { formatPhone } from "@/lib/domain/phone";
import { inboundText, REPORT_SHOW_LABEL, skipReasonText, type ReportShow } from "@/lib/domain/wa-reports";
import { fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

export const MESSAGE_STATUS: Record<ReportRow["status"], { label: string; className: string }> = {
  queued: { label: "Waiting", className: "bg-muted text-muted-foreground" },
  sending: { label: "Sending", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  sent: { label: "Sent", className: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" },
  delivered: { label: "Delivered", className: "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300" },
  read: { label: "Read", className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  failed: { label: "Failed", className: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
  skipped: { label: "Skipped", className: "bg-muted text-muted-foreground" },
  cancelled: { label: "Cancelled", className: "bg-muted text-muted-foreground" },
};

export function MessageStatusBadge({ status }: { status: ReportRow["status"] }) {
  const s = MESSAGE_STATUS[status];
  return <Badge className={cn("border-transparent", s.className)}>{s.label}</Badge>;
}

/** Which chips to offer, with their counts (chips with nothing in them are left out). */
function chipCounts(k: CampaignCounts): Partial<Record<ReportShow, number>> {
  return {
    all: k.total,
    delivered: k.delivered,
    read: k.read,
    unread: k.delivered - k.read,
    not_delivered: k.sent - k.delivered,
    failed: k.failed,
    replied: k.replied,
    opted_out: k.optedOut,
    skipped: k.skipped,
    waiting: k.queued,
    cancelled: k.cancelled,
  };
}

export function CampaignReport({
  campaignId,
  counts,
  rows,
  total,
  failures,
  buttons,
  filters,
  pageSize,
}: {
  campaignId: string;
  counts: CampaignCounts;
  rows: ReportRow[];
  total: number;
  failures: { code: number | null; text: string; n: number }[];
  buttons: { text: string; n: number }[];
  filters: { show: ReportShow; q?: string; page: number };
  pageSize: number;
}) {
  const params = { show: filters.show, q: filters.q, page: filters.page };
  const cc = chipCounts(counts);
  const chips = (Object.keys(REPORT_SHOW_LABEL) as ReportShow[])
    .filter((v) => v === "all" || v === filters.show || (cc[v] ?? 0) > 0)
    .map((v) => ({ value: v, label: REPORT_SHOW_LABEL[v] }));

  return (
    <section className="flex flex-col gap-4" aria-labelledby="report-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="report-heading" className="text-base font-semibold">
          Recipients
        </h3>
        {counts.replied > 0 && (
          <Link
            href={`/whatsapp/replies?campaign=${campaignId}`}
            className="text-sm underline-offset-2 hover:underline"
          >
            Read all replies
          </Link>
        )}
      </div>

      {(failures.length > 0 || buttons.length > 0) && (
        <div className="grid gap-3 md:grid-cols-2">
          {buttons.length > 0 && (
            <div className="rounded-lg border p-3">
              <h4 className="mb-2 text-sm font-medium">Button taps (people)</h4>
              <ul className="flex flex-col gap-1.5 text-sm">
                {buttons.map((b) => (
                  <li key={b.text} className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate">{b.text}</span>
                    <span className="tabular-nums">{b.n.toLocaleString("en-IN")}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {failures.length > 0 && (
            <div className="rounded-lg border p-3">
              <h4 className="mb-2 text-sm font-medium">Why messages failed</h4>
              <ul className="flex flex-col gap-1.5 text-sm">
                {failures.map((f) => (
                  <li key={String(f.code)} className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0">
                      {f.text}
                      {f.code !== null && <span className="text-muted-foreground ml-1 text-xs">({f.code})</span>}
                    </span>
                    <span className="tabular-nums">{f.n.toLocaleString("en-IN")}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <FilterChips label="Show recipients" options={chips} current={filters.show} params={params} counts={cc} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SearchBox q={filters.q} placeholder="Search number or name" keep={params} />
        <ReportExport campaignId={campaignId} show={filters.show} q={filters.q} total={total} />
      </div>

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Recipient</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden md:table-cell">Sent</TableHead>
              <TableHead className="hidden 2xl:table-cell">Delivered</TableHead>
              <TableHead className="hidden 2xl:table-cell">Read</TableHead>
              <TableHead className="hidden md:table-cell">Reply</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="align-top">
                  <div className="font-medium">
                    {r.leadId ? (
                      <Link href={`/leads/${r.leadId}`} className="hover:underline">
                        {r.leadName ?? r.name ?? formatPhone(r.phone)}
                      </Link>
                    ) : (
                      (r.name ?? "—")
                    )}
                  </div>
                  <div className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">
                    {formatPhone(r.phone)}
                  </div>
                </TableCell>
                <TableCell className="align-top whitespace-normal">
                  <div className="flex flex-wrap items-center gap-1">
                    <MessageStatusBadge status={r.status} />
                    {r.optedOut && <Badge variant="outline">Opted out</Badge>}
                  </div>
                  {r.status === "failed" && r.errorText && (
                    <p className="text-muted-foreground mt-1 max-w-72 text-xs">
                      {r.errorText}
                      {r.errorCode !== null && ` (${r.errorCode})`}
                    </p>
                  )}
                  {r.status === "skipped" && (
                    <p className="text-muted-foreground mt-1 text-xs">{skipReasonText(r.skipReason)}</p>
                  )}
                  {r.status === "queued" && r.attempts > 0 && r.errorText && (
                    <p className="text-muted-foreground mt-1 max-w-72 text-xs">{r.errorText}</p>
                  )}
                  {r.replies > 0 && (
                    <p className="mt-1 line-clamp-2 max-w-64 text-xs break-words md:hidden">
                      <span className="text-muted-foreground">Replied: </span>
                      {inboundText(r.lastReplyType ?? "text", r.lastReply)}
                    </p>
                  )}
                </TableCell>
                <TableCell className="hidden align-top text-xs whitespace-nowrap md:table-cell">
                  {r.sentAt ? fmtDateTime(r.sentAt) : "—"}
                </TableCell>
                <TableCell className="hidden align-top text-xs whitespace-nowrap 2xl:table-cell">
                  {r.deliveredAt ? fmtDateTime(r.deliveredAt) : "—"}
                </TableCell>
                <TableCell className="hidden align-top text-xs whitespace-nowrap 2xl:table-cell">
                  {r.readAt ? fmtDateTime(r.readAt) : "—"}
                </TableCell>
                <TableCell className="hidden align-top whitespace-normal md:table-cell">
                  {r.replies > 0 ? (
                    <div className="max-w-80">
                      <p className="line-clamp-2 text-sm break-words">
                        {inboundText(r.lastReplyType ?? "text", r.lastReply)}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {fmtDateTime(r.lastReplyAt)}
                        {r.replies > 1 && ` · ${r.replies} messages`}
                      </p>
                    </div>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-muted-foreground p-6 text-center">
                  Nobody matches.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <Pager page={filters.page} pageSize={pageSize} total={total} params={params} noun={["recipient", "recipients"]} />
    </section>
  );
}
