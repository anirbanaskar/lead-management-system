import { route } from "@/lib/api";
import { db } from "@/lib/db/pool";
import { upsertPushSubscription } from "@/lib/db/queries/push";
import { badRequest } from "@/lib/errors";
import { pushConfigured } from "@/lib/push/web-push";
import { subscribeSchema } from "@/lib/validation/push";

/** Saves this browser's push subscription, tied to the current sign-in. */
export const POST = route({ auth: "user", body: subscribeSchema }, async ({ user, body, req }) => {
  if (!pushConfigured()) throw badRequest("Push notifications aren't set up on the server yet.");
  await upsertPushSubscription(db, {
    userId: user.id,
    sessionId: user.sessionId,
    endpoint: body.endpoint,
    p256dh: body.keys.p256dh,
    auth: body.keys.auth,
    userAgent: req.headers.get("user-agent")?.slice(0, 300) ?? null,
  });
  return { ok: true };
});
