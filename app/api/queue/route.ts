import { z } from "zod";
import { route } from "@/lib/api";
import { isAdminRole, scopeFor } from "@/lib/auth/roles";
import { getQueue } from "@/lib/db/queries/queue";
import { getSetting } from "@/lib/db/queries/settings";

const Query = z.object({
  caller: z.union([z.uuid(), z.literal("unassigned")]).optional(),
  centre: z.uuid().optional(),
  per: z.coerce.number().int().min(1).max(100).default(50),
});

/** Work queue sections. Callers: their own leads. Admins: their scope, filterable by Caller / centre. */
export const GET = route({ auth: "user", query: Query }, async ({ user, query }) => {
  const admin = isAdminRole(user.role);
  const [queue, slaMinutes] = await Promise.all([
    getQueue(scopeFor(user), {
      callerId: admin ? query.caller : undefined,
      centreId: admin ? query.centre : undefined,
      perSection: query.per,
    }),
    getSetting("unattended_sla_minutes"),
  ]);
  return { ...queue, slaMinutes, serverTime: new Date().toISOString() };
});
