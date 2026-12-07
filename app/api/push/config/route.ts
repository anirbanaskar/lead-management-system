import { route } from "@/lib/api";
import { countDeliverableSubscriptions } from "@/lib/db/queries/push";
import { vapidPublicKey } from "@/lib/push/web-push";

/** Public VAPID key for PushManager.subscribe(), and how many of my devices get pushes. */
export const GET = route({ auth: "user" }, async ({ user }) => {
  const publicKey = vapidPublicKey();
  return {
    enabled: publicKey !== null,
    publicKey,
    devices: publicKey ? await countDeliverableSubscriptions(user.id) : 0,
  };
});
