import { z } from "zod";
import { route } from "@/lib/api";
import { listManagedUsers } from "@/lib/db/queries/user-admin";
import { createUser } from "@/lib/services/users";
import { createUserSchema } from "@/lib/validation/users";

const Query = z.object({
  role: z.enum(["admin", "caller"]).optional(),
  active: z.enum(["1", "0"]).optional(),
});

/** Super Admin: Admins + Callers. Admin: Callers in their centres. Callers: no access. */
export const GET = route({ auth: ["super_admin", "admin"], query: Query }, async ({ user, query }) => ({
  users: await listManagedUsers(user, { role: query.role, includeInactive: query.active !== "1" }),
}));

export const POST = route({ auth: ["super_admin", "admin"], body: createUserSchema }, async ({ user, body, ip }) =>
  createUser(user, body, { ip }),
);
