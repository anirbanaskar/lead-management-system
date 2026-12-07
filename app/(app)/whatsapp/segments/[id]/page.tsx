import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { SegmentActions } from "@/components/whatsapp/segment-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/guards";
import { listLeads } from "@/lib/db/queries/leads";
import { getSegmentInvalidRows, listSegmentMembers } from "@/lib/db/queries/whatsapp";
import { formatPhone } from "@/lib/domain/phone";
import { HttpError } from "@/lib/errors";
import { fmtDateTime } from "@/lib/format";
import { canUseWhatsApp, getSegmentView, leadFiltersFrom, segmentOwnerScope } from "@/lib/services/whatsapp";

export const metadata: Metadata = { title: "Segment" };

const n = (v: number) => v.toLocaleString("en-IN");
const PAGE = 50;

export default async function SegmentPage({ params, searchParams }: PageProps<"/whatsapp/segments/[id]">) {
  const user = await requireUser();
  if (!canUseWhatsApp(user)) redirect("/whatsapp");
  const { id } = await params;
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";

  const segment = await getSegmentView(user, id).catch((err) => {
    if (err instanceof HttpError && err.status === 404) notFound();
    throw err;
  });
  const canEdit = user.role !== "caller" || segment.ownerId === user.id;

  const [members, invalid, leads] = await Promise.all([
    segment.kind === "upload" ? listSegmentMembers(segment.id, { page, pageSize: PAGE, q: q || undefined }) : null,
    segment.kind === "upload" && segment.invalidCount > 0 ? getSegmentInvalidRows(segment.id) : Promise.resolve([]),
    segment.kind === "lead_filter" && segment.leadFilters
      ? listLeads(await segmentOwnerScope(segment.ownerId), {
          ...leadFiltersFrom(segment.leadFilters),
          page: 1,
          pageSize: 25,
        })
      : null,
  ]);
  const leadsHref = segment.leadFilters ? `/leads?${new URLSearchParams(segment.leadFilters).toString()}` : "/leads";
  const extraCols = segment.columns.slice(0, 3);
  const pages = members ? Math.max(1, Math.ceil(members.total / PAGE)) : 1;
  const pageHref = (p: number) => `?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) }).toString()}`;

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/whatsapp/segments"
        className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden /> Segments
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex flex-wrap items-center gap-2 text-xl font-semibold">
            {segment.name}
            {segment.archivedAt && <Badge variant="secondary">Archived</Badge>}
          </h2>
          <p className="text-muted-foreground text-sm">
            {segment.kind === "upload" ? `Uploaded from ${segment.fileName ?? "a file"}` : "Lead list filters (live)"} ·{" "}
            {segment.ownerName} · {fmtDateTime(segment.createdAt)}
          </p>
        </div>
        <SegmentActions id={segment.id} name={segment.name} archived={!!segment.archivedAt} canEdit={canEdit} />
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Numbers", n(segment.memberCount)],
          ["Linked to CRM leads", n(segment.matchedLeads)],
          ["Opted out (skipped)", n(segment.optedOut)],
          segment.kind === "upload"
            ? ["Invalid / repeated rows", `${n(segment.invalidCount)} / ${n(segment.duplicateCount)}`]
            : ["Will receive", n(Math.max(0, segment.memberCount - segment.optedOut))],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg border p-3">
            <dt className="text-muted-foreground text-xs">{k}</dt>
            <dd className="text-xl font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      {segment.kind === "lead_filter" && leads && (
        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground text-sm">
              Leads matching the saved filters right now
              {segment.ownerId !== user.id ? ` (as ${segment.ownerName} sees them)` : ""}. The list is worked out again
              when a campaign is sent.
            </p>
            <Button variant="outline" size="sm" render={<Link href={leadsHref} />}>
              <ExternalLink aria-hidden /> Open in Leads
            </Button>
          </div>
          <ul className="divide-y rounded-lg border text-sm">
            {leads.rows.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <Link href={`/leads/${l.id}`} className="font-medium hover:underline">
                  {l.fullName}
                </Link>
                <span className="text-muted-foreground text-xs">
                  {formatPhone(l.phone)} · {l.programName ?? "—"} · {l.stageName}
                </span>
              </li>
            ))}
            {leads.total > leads.rows.length && (
              <li className="text-muted-foreground px-3 py-2 text-xs">
                …and {n(leads.total - leads.rows.length)} more
              </li>
            )}
          </ul>
        </section>
      )}

      {members && (
        <section className="flex flex-col gap-2">
          <form className="flex gap-2" action="">
            <input
              name="q"
              defaultValue={q}
              placeholder="Search number or name"
              aria-label="Search members"
              className="border-input h-9 w-64 rounded-md border bg-transparent px-3 text-sm"
            />
            <Button type="submit" variant="outline" size="sm" className="h-9">
              Search
            </Button>
          </form>
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-14">Row</TableHead>
                  <TableHead>Mobile</TableHead>
                  <TableHead>Name</TableHead>
                  {extraCols.map((c) => (
                    <TableHead key={c} className="hidden lg:table-cell">
                      {c}
                    </TableHead>
                  ))}
                  <TableHead>CRM lead</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.rows.map((m) => (
                  <TableRow key={m.phone} className={m.optedOut ? "opacity-60" : undefined}>
                    <TableCell className="text-muted-foreground tabular-nums">{m.rowNumber ?? "—"}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {formatPhone(m.phone)}
                      {m.optedOut && (
                        <Badge variant="secondary" className="ml-2">
                          Opted out
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>{m.name ?? "—"}</TableCell>
                    {extraCols.map((c) => (
                      <TableCell key={c} className="hidden max-w-48 truncate lg:table-cell">
                        {m.data[c] ?? ""}
                      </TableCell>
                    ))}
                    <TableCell>
                      {m.leadId ? (
                        <Link href={`/leads/${m.leadId}`} className="hover:underline">
                          {m.leadName}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {members.rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4 + extraCols.length} className="text-muted-foreground p-6 text-center">
                      No numbers match.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          <div className="text-muted-foreground flex items-center justify-between text-sm">
            <span>
              {n(members.total)} number{members.total === 1 ? "" : "s"}
            </span>
            <div className="flex items-center gap-2">
              {page > 1 && (
                <Button variant="outline" size="sm" render={<Link href={pageHref(page - 1)} />}>
                  Previous
                </Button>
              )}
              <span>
                {page} / {pages}
              </span>
              {page < pages && (
                <Button variant="outline" size="sm" render={<Link href={pageHref(page + 1)} />}>
                  Next
                </Button>
              )}
            </div>
          </div>
        </section>
      )}

      {invalid.length > 0 && (
        <details className="rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-medium">
            {n(segment.invalidCount)} row{segment.invalidCount === 1 ? "" : "s"} skipped as invalid
          </summary>
          <ul className="mt-2 flex max-h-64 flex-col gap-1 overflow-auto">
            {invalid.map((r) => (
              <li key={`${r.row}-${r.value}`} className="text-muted-foreground">
                Row {r.row}: <span className="text-foreground">{r.value || "(blank)"}</span> — {r.reason}
              </li>
            ))}
            {segment.invalidCount > invalid.length && <li>…and {n(segment.invalidCount - invalid.length)} more</li>}
          </ul>
        </details>
      )}
    </div>
  );
}
