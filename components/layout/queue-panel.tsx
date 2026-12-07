"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AlarmClock, CalendarClock, CalendarDays, ChevronDown, Inbox, RefreshCw, type LucideIcon } from "lucide-react";
import { useQueue } from "@/components/queue/queue-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/client/api-fetch";
import type { QueueItem, QueueSection } from "@/lib/db/queries/queue";
import { fmtRelative, IST } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatInTimeZone } from "date-fns-tz";

/**
 * Persistent work queue (Section 6): Unattended, Overdue, Today (by time slot), Upcoming (by date).
 * Desktop: always-visible right panel. Mobile: drawer from the header badge.
 * Admins can narrow it to one Caller (or Unassigned) and one centre.
 */
const SECTIONS: { key: QueueSection; label: string; icon: LucideIcon; empty: string }[] = [
  { key: "unattended", label: "Unattended", icon: Inbox, empty: "Every new lead has been called." },
  { key: "overdue", label: "Overdue follow-ups", icon: AlarmClock, empty: "Nothing overdue." },
  { key: "today", label: "Today's follow-ups", icon: CalendarClock, empty: "No more follow-ups today." },
  { key: "upcoming", label: "Next 7 days", icon: CalendarDays, empty: "Nothing scheduled this week." },
];

const time = (d: Date | string) => formatInTimeZone(new Date(d), IST, "h:mm a").toLowerCase();
const slotOf = (d: Date | string) => {
  const h = Number(formatInTimeZone(new Date(d), IST, "H"));
  return h < 12 ? "Morning" : h < 17 ? "Afternoon" : "Evening";
};
const dayOf = (d: Date | string) => formatInTimeZone(new Date(d), IST, "EEE, d MMM");

export function QueuePanel({ isAdmin, onNavigate }: { isAdmin: boolean; onNavigate?: () => void }) {
  const { data, loading, error, filters, setFilters, reload } = useQueue();
  const [open, setOpen] = useState<Record<QueueSection, boolean>>({
    unattended: true,
    overdue: true,
    today: true,
    upcoming: false,
    later: false,
  });
  const now = data ? new Date(data.serverTime).getTime() : 0;
  const bySection = useMemo(() => {
    const m = new Map<QueueSection, QueueItem[]>();
    for (const it of data?.items ?? []) m.set(it.section, [...(m.get(it.section) ?? []), it]);
    return m;
  }, [data]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Work queue</h2>
        <Button variant="ghost" size="icon-sm" aria-label="Refresh work queue" onClick={reload}>
          <RefreshCw className={cn(loading && "animate-spin")} />
        </Button>
      </div>
      {isAdmin && <AdminFilters filters={filters} setFilters={setFilters} />}
      {error && <p className="text-destructive text-xs">{error}</p>}

      {SECTIONS.map(({ key, label, icon: Icon, empty }) => {
        const items = bySection.get(key) ?? [];
        const count = data?.counts[key] ?? 0;
        const danger =
          (key === "overdue" && count > 0) ||
          (key === "unattended" && items.some((i) => isLate(i, now, data?.slaMinutes)));
        return (
          <section key={key} aria-label={label} className="bg-card rounded-lg border">
            <button
              type="button"
              className="flex w-full items-center gap-2 p-3 text-left"
              aria-expanded={open[key]}
              onClick={() => setOpen((o) => ({ ...o, [key]: !o[key] }))}
            >
              <Icon className={cn("size-4", danger ? "text-destructive" : "text-muted-foreground")} aria-hidden />
              <h3 className="flex-1 text-sm font-medium">{label}</h3>
              {data ? (
                <Badge variant={danger ? "destructive" : "secondary"}>{count}</Badge>
              ) : (
                <Skeleton className="h-5 w-6" />
              )}
              <ChevronDown
                className={cn("text-muted-foreground size-4 transition-transform", open[key] && "rotate-180")}
                aria-hidden
              />
            </button>
            {open[key] && data && (
              <div className="border-t px-1 py-1">
                {items.length === 0 ? (
                  <p className="text-muted-foreground px-2 py-2 text-xs">{empty}</p>
                ) : (
                  <Grouped
                    section={key}
                    items={items}
                    now={now}
                    sla={data.slaMinutes}
                    isAdmin={isAdmin}
                    onNavigate={onNavigate}
                  />
                )}
                {count > items.length && (
                  <Link
                    href={queueListHref(key)}
                    onClick={onNavigate}
                    className="text-primary block px-2 py-1.5 text-xs font-medium"
                  >
                    See all {count}
                  </Link>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function isLate(i: QueueItem, now: number, sla?: number) {
  return !!(i.needsAttentionSince && sla && now - new Date(i.needsAttentionSince).getTime() > sla * 60_000);
}

function queueListHref(section: QueueSection) {
  return section === "overdue"
    ? "/leads?followUp=overdue"
    : section === "today"
      ? "/leads?followUp=today"
      : section === "unattended"
        ? "/leads?neverCalled=1&state=open"
        : "/leads?followUp=upcoming&sort=follow_up&dir=asc";
}

function Grouped({
  section,
  items,
  now,
  sla,
  isAdmin,
  onNavigate,
}: {
  section: QueueSection;
  items: QueueItem[];
  now: number;
  sla: number;
  isAdmin: boolean;
  onNavigate?: () => void;
}) {
  const groupKey =
    section === "today"
      ? (i: QueueItem) => slotOf(i.nextFollowUpAt!)
      : section === "upcoming"
        ? (i: QueueItem) => dayOf(i.nextFollowUpAt!)
        : null;
  if (!groupKey) {
    return (
      <ul>
        {items.map((i) => (
          <Row key={i.id} item={i} section={section} now={now} sla={sla} isAdmin={isAdmin} onNavigate={onNavigate} />
        ))}
      </ul>
    );
  }
  const groups: [string, QueueItem[]][] = [];
  for (const i of items) {
    const k = groupKey(i);
    const g = groups.find(([name]) => name === k);
    if (g) g[1].push(i);
    else groups.push([k, [i]]);
  }
  return (
    <>
      {groups.map(([name, list]) => (
        <div key={name}>
          <p className="text-muted-foreground px-2 pt-2 text-[11px] font-semibold tracking-wide uppercase">{name}</p>
          <ul>
            {list.map((i) => (
              <Row
                key={i.id}
                item={i}
                section={section}
                now={now}
                sla={sla}
                isAdmin={isAdmin}
                onNavigate={onNavigate}
              />
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

function Row({
  item: i,
  section,
  now,
  sla,
  isAdmin,
  onNavigate,
}: {
  item: QueueItem;
  section: QueueSection;
  now: number;
  sla: number;
  isAdmin: boolean;
  onNavigate?: () => void;
}) {
  const late = section === "unattended" && isLate(i, now, sla);
  const when =
    section === "unattended"
      ? fmtRelative(i.needsAttentionSince, now)
      : section === "overdue"
        ? fmtRelative(i.nextFollowUpAt, now)
        : section === "today"
          ? time(i.nextFollowUpAt!)
          : `${dayOf(i.nextFollowUpAt!)}, ${time(i.nextFollowUpAt!)}`;
  return (
    <li>
      <Link
        href={`/leads/${i.id}`}
        onClick={onNavigate}
        className="hover:bg-muted flex flex-col gap-0.5 rounded-md px-2 py-2"
      >
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{i.fullName}</span>
          <span
            className={cn(
              "shrink-0 text-xs tabular-nums",
              late || section === "overdue" ? "text-destructive font-semibold" : "text-muted-foreground",
            )}
          >
            {when}
          </span>
        </span>
        <span className="text-muted-foreground truncate text-xs">
          {section === "unattended"
            ? [i.enquiryCount > 1 ? "Enquired again" : null, i.programName, i.centreName].filter(Boolean).join(" · ") ||
              "New lead"
            : [i.statusName, i.lastRemarks].filter(Boolean).join(" — ") || i.stageName}
        </span>
        {isAdmin && (
          <span className="text-muted-foreground truncate text-[11px]">{i.assigneeName ?? "Unassigned"}</span>
        )}
      </Link>
    </li>
  );
}

function AdminFilters({
  filters,
  setFilters,
}: {
  filters: { caller: string; centre: string };
  setFilters: (f: { caller: string; centre: string }) => void;
}) {
  const [callers, setCallers] = useState<{ id: string; name: string }[]>([]);
  const [centres, setCentres] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiFetch<{ callers: { id: string; name: string }[] }>("/api/callers"),
      apiFetch<{ centres: { id: string; name: string }[] }>("/api/lookups"),
    ])
      .then(([c, l]) => {
        if (cancelled) return;
        setCallers(c.callers);
        setCentres(l.centres);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="grid grid-cols-2 gap-2">
      <NativeSelect
        aria-label="Show queue for Caller"
        value={filters.caller}
        onChange={(e) => setFilters({ ...filters, caller: e.target.value })}
      >
        <option value="">All callers</option>
        <option value="unassigned">Unassigned</option>
        {callers.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect
        aria-label="Show queue for centre"
        value={filters.centre}
        onChange={(e) => setFilters({ ...filters, centre: e.target.value })}
      >
        <option value="">All centres</option>
        {centres.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}
