import type { Metadata } from "next";
import Link from "next/link";
import { Bell } from "lucide-react";
import { NOTIFICATION_ICON } from "@/components/notifications/icons";
import { MarkAllRead } from "@/components/notifications/mark-all-read";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/guards";
import { listNotificationHistory, listNotifications, type NotificationCursor } from "@/lib/db/queries/notifications";
import { fmtDateTime, fmtRelative } from "@/lib/format";
import { requestTime } from "@/lib/request-time";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Notifications" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseCursor(v: string | string[] | undefined): NotificationCursor | null {
  if (typeof v !== "string") return null;
  const i = v.lastIndexOf("~");
  const at = v.slice(0, i);
  const id = v.slice(i + 1);
  return i > 0 && UUID.test(id) && !Number.isNaN(Date.parse(at)) ? { at, id } : null;
}

/**
 * Everything the bell has shown, kept for 90 days (unread: 180). Your own notifications only.
 */
export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  const user = await requireUser();
  const sp = await searchParams;
  const unreadOnly = sp.show === "unread";
  const before = parseCursor(sp.before);
  const [{ items, next }, { unread }] = await Promise.all([
    listNotificationHistory(user.id, { before, unreadOnly, limit: 50 }),
    listNotifications(user.id, 1),
  ]);
  const now = requestTime();
  const href = (q: Record<string, string>) => `/notifications?${new URLSearchParams(q).toString()}`;
  const base: Record<string, string> = unreadOnly ? { show: "unread" } : {};

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Notifications</h1>
          <p className="text-muted-foreground text-sm">
            New leads, re-enquiries and follow-up reminders. Kept for 90 days.
          </p>
        </div>
        {unread > 0 && <MarkAllRead />}
      </div>

      <nav aria-label="Show" className="flex gap-2">
        <Button size="sm" variant={unreadOnly ? "outline" : "secondary"} render={<Link href="/notifications" />}>
          All
        </Button>
        <Button
          size="sm"
          variant={unreadOnly ? "secondary" : "outline"}
          render={<Link href={href({ show: "unread" })} />}
        >
          Unread{unread > 0 ? ` (${unread})` : ""}
        </Button>
      </nav>

      {items.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-lg border p-10 text-center text-sm">
          <Bell className="size-6" aria-hidden />
          {before ? "No older notifications." : unreadOnly ? "You're all caught up." : "Nothing yet."}
        </div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {items.map((n) => {
            const Icon = NOTIFICATION_ICON[n.type] ?? Bell;
            const inner = (
              <div className={cn("flex gap-3 px-4 py-3", !n.readAt && "bg-primary/5")}>
                <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className={cn("text-sm", !n.readAt && "font-medium")}>
                    {n.title}
                    {!n.readAt && <span className="sr-only"> (unread)</span>}
                  </div>
                  {n.body && <div className="text-muted-foreground text-sm">{n.body}</div>}
                  <time
                    dateTime={new Date(n.createdAt).toISOString()}
                    title={fmtDateTime(n.createdAt)}
                    className="text-muted-foreground mt-0.5 block text-xs"
                  >
                    {fmtRelative(n.createdAt, now)} · {fmtDateTime(n.createdAt)}
                  </time>
                </div>
              </div>
            );
            return (
              <li key={n.id}>
                {n.url ? (
                  <Link href={n.url} className="hover:bg-muted block">
                    {inner}
                  </Link>
                ) : (
                  inner
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex justify-between gap-2">
        {before ? (
          <Button variant="ghost" render={<Link href={href(base)} />}>
            Newest
          </Button>
        ) : (
          <span />
        )}
        {next && (
          <Button variant="outline" render={<Link href={href({ ...base, before: `${next.at}~${next.id}` })} />}>
            Older
          </Button>
        )}
      </div>
    </div>
  );
}
