import type { Metadata } from "next";
import { CallsReport } from "@/components/calls/calls-report";
import { requireRole } from "@/lib/auth/guards";
import { scopeFor } from "@/lib/auth/roles";
import { listCallMakers, listCalls, resolveCallRange } from "@/lib/db/queries/calls-report";
import { getLookups } from "@/lib/db/queries/taxonomy";
import { istToday } from "@/lib/format";
import { parseCallFilters } from "@/lib/validation/calls";

export const metadata: Metadata = { title: "Calls" };

/** Calls report (Admins): filters in the URL, export to CSV / Excel. */
export default async function CallsPage({ searchParams }: PageProps<"/calls">) {
  const user = await requireRole("super_admin", "admin");
  const filters = parseCallFilters(await searchParams);
  const range = resolveCallRange(filters, istToday());
  const centreIds = user.role === "admin" && user.centreIds.length ? user.centreIds : null;

  const [{ rows, summary }, callers, lookups] = await Promise.all([
    listCalls(scopeFor(user), filters, range),
    listCallMakers(centreIds),
    getLookups(),
  ]);
  const centres = centreIds ? lookups.centres.filter((c) => centreIds.includes(c.id)) : lookups.centres;

  return (
    <CallsReport
      rows={rows}
      summary={summary}
      range={range}
      page={filters.page}
      pageSize={filters.pageSize}
      callers={callers}
      centres={centres}
      statuses={lookups.statuses}
    />
  );
}
