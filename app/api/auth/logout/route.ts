import { route } from "@/lib/api";
import { endSession } from "@/lib/auth/session";
import { db } from "@/lib/db/pool";
import { writeAudit } from "@/lib/db/queries/audit";
import { deletePushSubscriptionsForSession } from "@/lib/db/queries/push";

export const POST = route({ auth: "user" }, async ({ user, ip }) => {
  await deletePushSubscriptionsForSession(user.sessionId); // this device stops getting pushes
  await endSession(user.sessionId);
  await writeAudit(db, { actorId: user.id, entityType: "user", entityId: user.id, action: "logout", ip });
  return { ok: true };
});
