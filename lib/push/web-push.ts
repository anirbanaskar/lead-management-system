import "server-only";
import webpush from "web-push";
import { listDeliverableSubscriptions, markPushFailure, markPushSuccess } from "@/lib/db/queries/push";
import { getEnv } from "@/lib/env";
import type { PushPayload } from "@/lib/push/payloads";
import { logger } from "@/lib/logger";

let configured: boolean | undefined;

/** True when VAPID keys are set. Without them the app works, just without push. */
export function pushConfigured(): boolean {
  if (configured !== undefined) return configured;
  const env = getEnv();
  configured = !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT);
  if (configured) webpush.setVapidDetails(env.VAPID_SUBJECT!, env.VAPID_PUBLIC_KEY!, env.VAPID_PRIVATE_KEY!);
  return configured;
}

export function vapidPublicKey(): string | null {
  return pushConfigured() ? getEnv().VAPID_PUBLIC_KEY! : null;
}

/**
 * Sends one payload per user to all of that user's signed-in devices.
 * Returns the users that had at least one successful delivery.
 */
export async function sendPushToUsers(messages: Map<string, PushPayload[]>): Promise<Set<string>> {
  const delivered = new Set<string>();
  if (!pushConfigured() || messages.size === 0) return delivered;

  const subs = await listDeliverableSubscriptions([...messages.keys()]);
  const ok: string[] = [];
  await Promise.all(
    subs.flatMap((s) =>
      (messages.get(s.userId) ?? []).map(async (payload) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify(payload),
            { TTL: 6 * 60 * 60, urgency: "high", timeout: 10_000 },
          );
          ok.push(s.id);
          delivered.add(s.userId);
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          const gone = status === 404 || status === 410;
          if (!gone) logger.warn("push send failed", { status, subscriptionId: s.id });
          await markPushFailure(s.id, gone);
        }
      }),
    ),
  );
  await markPushSuccess([...new Set(ok)]);
  return delivered;
}
