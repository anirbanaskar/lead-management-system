import { route } from "@/lib/api";
import { listActiveCallers } from "@/lib/db/queries/user-admin";

/** Active Callers the signed-in Admin can assign leads to. */
export const GET = route({ auth: ["super_admin", "admin"] }, async ({ user }) => ({
  callers: await listActiveCallers(user.role === "admin" && user.centreIds.length ? user.centreIds : null),
}));
