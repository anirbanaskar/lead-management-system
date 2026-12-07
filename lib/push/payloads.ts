import type { PendingPush } from "@/lib/db/queries/notifications";

/** What the service worker (public/sw.js) receives and shows. */
export interface PushPayload {
  title: string;
  body?: string;
  url?: string;
  /** Same tag replaces an earlier notification instead of stacking (e.g. one per lead). */
  tag?: string;
}

/** More than this many alerts for one person in one go become a single summary push. */
export const BATCH_THRESHOLD = 3;

/** Turns one user's pending notifications into the pushes to send. */
export function buildPayloads(items: PendingPush[]): PushPayload[] {
  if (items.length <= BATCH_THRESHOLD) {
    return items.map((n) => ({
      title: n.title,
      body: n.body ?? undefined,
      url: n.url ?? "/",
      tag: n.leadId ? `lead-${n.leadId}` : `n-${n.id}`,
    }));
  }
  const lines = items.slice(0, 3).map((n) => n.title);
  const more = items.length - lines.length;
  return [
    {
      title: `${items.length} new alerts`,
      body: lines.join("\n") + (more > 0 ? `\n+${more} more` : ""),
      url: "/my-day",
      tag: "summary",
    },
  ];
}
