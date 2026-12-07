"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { NOTIFICATION_ICON } from "@/components/notifications/icons";
import { refreshQueue } from "@/components/queue/queue-context";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { apiFetch } from "@/lib/client/api-fetch";
import type { NotificationItem } from "@/lib/db/queries/notifications";
import { fmtRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

interface Feed {
  unread: number;
  items: NotificationItem[];
  fetchedAt: number;
}

/**
 * Header bell: the same alerts that are pushed, kept in-app so nothing is lost if a push was
 * missed. Refreshes every minute, when the tab comes back, and instantly when a push arrives.
 */
export function NotificationsBell() {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<Omit<Feed, "fetchedAt">>("/api/notifications");
      setFeed({ ...data, fetchedAt: Date.now() });
    } catch {
      // keep the last feed; the next tick retries
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const timer = setInterval(load, 60_000);
    const onVisible = () => document.visibilityState === "visible" && load();
    const onPush = (e: MessageEvent) => {
      if (e.data?.type !== "push") return;
      void load();
      refreshQueue();
    };
    document.addEventListener("visibilitychange", onVisible);
    navigator.serviceWorker?.addEventListener("message", onPush);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      navigator.serviceWorker?.removeEventListener("message", onPush);
    };
  }, [load]);

  async function onOpenChange(next: boolean) {
    setOpen(next);
    if (next && feed && feed.unread > 0) {
      // Opening the list counts as reading it; unread rows stay highlighted until it closes.
      await apiFetch("/api/notifications/read", { json: {} }).catch(() => {});
    }
    if (!next) void load();
  }

  const unread = feed?.unread ?? 0;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-lg"
            className="relative"
            aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
          >
            <Bell />
            {unread > 0 && (
              <span className="bg-destructive absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-none font-semibold text-white tabular-nums">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </Button>
        }
      />
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-1.5rem))] gap-0 p-0">
        <div className="border-b px-3 py-2.5 text-sm font-semibold">Notifications</div>
        {!feed || feed.items.length === 0 ? (
          <p className="text-muted-foreground p-6 text-center text-sm">
            {feed ? "Nothing yet. New leads and reminders show up here." : "Loading…"}
          </p>
        ) : (
          <ul className="max-h-[60vh] overflow-y-auto">
            {feed.items.map((n) => {
              const Icon = NOTIFICATION_ICON[n.type] ?? Bell;
              const body = (
                <div className={cn("flex gap-3 px-3 py-2.5", !n.readAt && "bg-primary/5")}>
                  <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className={cn("text-sm", !n.readAt && "font-medium")}>{n.title}</div>
                    {n.body && <div className="text-muted-foreground line-clamp-2 text-xs">{n.body}</div>}
                    <div className="text-muted-foreground mt-0.5 text-xs">
                      {fmtRelative(n.createdAt, feed.fetchedAt)}
                    </div>
                  </div>
                </div>
              );
              return (
                <li key={n.id} className="border-b last:border-b-0">
                  {n.url ? (
                    <Link href={n.url} onClick={() => setOpen(false)} className="hover:bg-muted block">
                      {body}
                    </Link>
                  ) : (
                    body
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <Link
          href="/notifications"
          onClick={() => setOpen(false)}
          className="text-primary hover:bg-muted block border-t px-3 py-2 text-center text-sm font-medium"
        >
          See all notifications
        </Link>
      </PopoverContent>
    </Popover>
  );
}
