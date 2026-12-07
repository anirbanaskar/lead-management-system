import { route } from "@/lib/api";
import { deletePushSubscription } from "@/lib/db/queries/push";
import { unsubscribeSchema } from "@/lib/validation/push";

export const POST = route({ auth: "user", body: unsubscribeSchema }, async ({ user, body }) => {
  await deletePushSubscription(user.id, body.endpoint);
  return { ok: true };
});
