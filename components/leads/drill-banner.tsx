import Link from "next/link";
import { LayoutDashboard, X } from "lucide-react";
import { formatRange } from "@/lib/domain/date-range";
import { activeUtm, describeUtm, UTM_PARAMS } from "@/lib/domain/utm";
import type { Lookups } from "@/lib/db/queries/taxonomy";
import type { LeadFilters } from "@/lib/validation/leads";

export const DRILL_KEYS = [
  "ev",
  "evFrom",
  "evTo",
  "evBy",
  "evStatus",
  "evStage",
  "campaign",
  "minAge",
  ...UTM_PARAMS,
] as const;

/** Explains the extra filters a dashboard link applied (they aren't in the filter panel), with a way out. */
export function DrillBanner({
  filters: f,
  lookups,
  userNames,
  searchParams,
}: {
  filters: LeadFilters;
  lookups: Lookups;
  userNames: Record<string, string>;
  searchParams: Record<string, string | string[] | undefined>;
}) {
  if (!f.ev && !f.campaign && !f.minAge && !activeUtm(f).length) return null;

  const names = (ids: string[], list: { id: string; name: string }[]) =>
    ids.map((id) => list.find((o) => o.id === id)?.name ?? "—").join(", ");
  const when =
    f.evFrom && f.evTo
      ? formatRange({ from: f.evFrom, to: f.evTo })
      : f.evFrom
        ? `since ${f.evFrom}`
        : f.evTo
          ? `until ${f.evTo}`
          : "at any time";

  const parts: string[] = [];
  if (f.ev === "called" || f.ev === "connected") {
    let s = `${f.ev === "connected" ? "Had a connected call" : "Called"} ${when}`;
    if (f.evBy.length) s += ` by ${f.evBy.map((id) => userNames[id] ?? "—").join(", ")}`;
    if (f.evStatus.length) s += ` with status ${names(f.evStatus, lookups.statuses)}`;
    parts.push(s);
  } else if (f.ev === "entered") {
    const stages = f.evStage.length ? names(f.evStage, lookups.stages) : "any stage";
    parts.push(`${f.evStage.length > 1 ? "Reached" : "Entered"} ${stages} ${when}`);
  }
  if (f.campaign) parts.push(f.campaign === "-" ? "No campaign or form" : `Campaign / form “${f.campaign}”`);
  parts.push(...describeUtm(f));
  if (f.minAge) parts.push(`Created more than ${f.minAge} hours ago`);

  // Same URL without the drill-down keys.
  const keep = new URLSearchParams();
  for (const [k, v] of Object.entries(searchParams)) {
    if ((DRILL_KEYS as readonly string[]).includes(k) || k === "page" || v === undefined) continue;
    keep.set(k, Array.isArray(v) ? v.join(",") : v);
  }
  const clearHref = keep.size ? `/leads?${keep}` : "/leads";

  return (
    <div className="bg-primary/5 border-primary/20 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-sm">
      <LayoutDashboard className="text-primary size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="font-medium">From the dashboard:</span> {parts.join(" · ")}
      </span>
      <Link href={clearHref} className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
        <X className="size-3.5" aria-hidden /> Remove
      </Link>
    </div>
  );
}
