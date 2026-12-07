import "server-only";
import { asPlatform } from "@/lib/db/pool";
import { claimPendingPushes, setPushStatus, type PendingPush } from "@/lib/db/queries/notifications";
import { buildPayloads } from "@/lib/push/payloads";
import { pushConfigured, sendPushToUsers } from "@/lib/push/web-push";

/**
 * Sends every pending notification as a push, for all projects at once. Safe to run
 * concurrently (rows are claimed).
 */
export function dispatchPendingPushes(): Promise<{ sent: number; skipped: number }> {
  return asPlatform(dispatchAll);
}

/** The Super Admin's pushes open through /platform/open so the right project is switched to first. */
function forProject(n: PendingPush): PendingPush {
  if (!n.toOwner) return n;
  return { ...n, url: `/platform/open/${n.projectId}?next=${encodeURIComponent(n.url ?? "/dashboard")}` };
}

async function dispatchAll(): Promise<{ sent: number; skipped: number }> {
  let sent = 0;
  let skipped = 0;
  for (;;) {
    const batch = await claimPendingPushes(200);
    if (batch.length === 0) break;
    if (!pushConfigured()) {
      await setPushStatus(
        batch.map((n) => n.id),
        "skipped",
      );
      skipped += batch.length;
      continue;
    }

    const byUser = new Map<string, PendingPush[]>();
    for (const n of batch) byUser.set(n.userId, [...(byUser.get(n.userId) ?? []), forProject(n)]);
    const messages = new Map([...byUser].map(([userId, items]) => [userId, buildPayloads(items)]));
    const delivered = await sendPushToUsers(messages);

    // Users with no signed-in device: keep the in-app notification, mark the push skipped.
    const notDelivered = batch.filter((n) => !delivered.has(n.userId)).map((n) => n.id);
    await setPushStatus(notDelivered, "skipped");
    sent += batch.length - notDelivered.length;
    skipped += notDelivered.length;
    if (batch.length < 200) break;
  }
  return { sent, skipped };
}
