"use client";

import Link from "next/link";
import { MessageCircle, Phone } from "lucide-react";
import { useCallLogger } from "@/components/calls/call-logger";
import { DeviceSetupCard } from "@/components/pwa/device-setup-card";
import { ColorBadge, PriorityBadge } from "@/components/leads/badges";
import { useQueue } from "@/components/queue/queue-context";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { QueueItem, QueueSection } from "@/lib/db/queries/queue";
import { whatsappLink } from "@/lib/domain/phone";
import { fmtDateTime, fmtRelative, IST } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatInTimeZone } from "date-fns-tz";

/** Caller home (Section 6): overdue (red) → today → new uncalled → everything else, counts on top. */
const BLOCKS: { key: string; label: string; sections: QueueSection[]; tone: string; empty: string }[] = [
  {
    key: "overdue",
    label: "Overdue",
    sections: ["overdue"],
    tone: "text-destructive",
    empty: "Nothing overdue. Nice.",
  },
  { key: "today", label: "Today", sections: ["today"], tone: "text-primary", empty: "No more follow-ups today." },
  {
    key: "new",
    label: "New",
    sections: ["unattended"],
    tone: "text-amber-600 dark:text-amber-400",
    empty: "No new leads waiting.",
  },
  {
    key: "rest",
    label: "Everything else",
    sections: ["upcoming", "later"],
    tone: "text-muted-foreground",
    empty: "Nothing else open.",
  },
];

export function MyDay({ firstName }: { firstName: string }) {
  const { data, loading } = useQueue();
  const now = data ? new Date(data.serverTime).getTime() : 0;
  const count = (sections: QueueSection[]) => sections.reduce((n, s) => n + (data?.counts[s] ?? 0), 0);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Hi {firstName}</h1>
        <p className="text-muted-foreground text-sm">
          {data ? `Today, ${formatInTimeZone(now, IST, "EEEE d MMMM")}` : "Loading your day…"}
        </p>
      </div>

      <DeviceSetupCard />

      <div className="grid grid-cols-4 gap-2">
        {BLOCKS.map((b) => (
          <a key={b.key} href={`#${b.key}`} className="bg-card rounded-lg border p-3 text-center">
            {data ? (
              <div
                className={cn(
                  "text-2xl font-semibold tabular-nums",
                  count(b.sections) > 0 ? b.tone : "text-muted-foreground",
                )}
              >
                {count(b.sections)}
              </div>
            ) : (
              <Skeleton className="mx-auto h-8 w-8" />
            )}
            <div className="text-muted-foreground text-xs">{b.label}</div>
          </a>
        ))}
      </div>

      {loading && !data ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      ) : (
        BLOCKS.map((b) => {
          const items = (data?.items ?? []).filter((i) => b.sections.includes(i.section));
          const total = count(b.sections);
          return (
            <section key={b.key} id={b.key} aria-labelledby={`${b.key}-h`} className="scroll-mt-20">
              <h2 id={`${b.key}-h`} className={cn("mb-2 text-sm font-semibold", total > 0 && b.tone)}>
                {b.label} {total > 0 && <span className="tabular-nums">({total})</span>}
              </h2>
              {items.length === 0 ? (
                <p className="text-muted-foreground rounded-lg border border-dashed p-4 text-sm">{b.empty}</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {items.map((i) => (
                    <LeadCard
                      key={i.id}
                      item={i}
                      now={now}
                      slaMinutes={data?.slaMinutes ?? 120}
                      overdue={b.key === "overdue"}
                    />
                  ))}
                </ul>
              )}
              {total > items.length && (
                <Link
                  href="/leads?state=open&sort=follow_up&dir=asc"
                  className="text-primary mt-2 block text-sm font-medium"
                >
                  See all {total} in Leads
                </Link>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}

function LeadCard({
  item: i,
  now,
  slaMinutes,
  overdue,
}: {
  item: QueueItem;
  now: number;
  slaMinutes: number;
  overdue: boolean;
}) {
  const { startCall } = useCallLogger();
  const lateNew =
    i.section === "unattended" &&
    i.needsAttentionSince &&
    now - new Date(i.needsAttentionSince).getTime() > slaMinutes * 60_000;
  const when =
    i.section === "unattended"
      ? `Added ${fmtRelative(i.needsAttentionSince, now)}${i.enquiryCount > 1 ? " · enquired again" : ""}`
      : i.nextFollowUpAt
        ? `${overdue ? "Was due" : "Due"} ${fmtDateTime(i.nextFollowUpAt)} (${fmtRelative(i.nextFollowUpAt, now)})`
        : "No follow-up set";

  return (
    <li
      className={cn(
        "bg-card flex items-start gap-3 rounded-lg border p-3",
        (overdue || lateNew) && "border-destructive/40 bg-destructive/5",
      )}
    >
      <Link href={`/leads/${i.id}`} className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">{i.fullName}</span>
          <PriorityBadge priority={i.priority} showLabel={false} />
        </div>
        <div className="text-muted-foreground truncate text-xs">
          {[i.programName, i.centreName].filter(Boolean).join(" · ") || "No course yet"}
        </div>
        <div
          className={cn("mt-1 text-xs", overdue || lateNew ? "text-destructive font-medium" : "text-muted-foreground")}
        >
          {when}
        </div>
        {(i.statusName || i.lastRemarks) && (
          <div className="mt-1.5 flex min-w-0 items-center gap-2">
            {i.statusName && <ColorBadge color={i.statusColor}>{i.statusName}</ColorBadge>}
            {i.lastRemarks && <span className="text-muted-foreground truncate text-xs">{i.lastRemarks}</span>}
          </div>
        )}
      </Link>
      <div className="flex shrink-0 flex-col gap-2">
        <Button
          size="icon-lg"
          className="size-12"
          aria-label={`Call ${i.fullName}`}
          onClick={() => startCall({ id: i.id, fullName: i.fullName, phone: i.phone })}
        >
          <Phone className="size-5" />
        </Button>
        <Button
          size="icon-lg"
          variant="outline"
          className="size-12"
          aria-label={`WhatsApp ${i.fullName}`}
          render={<a href={whatsappLink(i.phone)} target="_blank" rel="noopener noreferrer" />}
        >
          <MessageCircle className="size-5" />
        </Button>
      </div>
    </li>
  );
}
