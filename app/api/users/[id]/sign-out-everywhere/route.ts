import { route } from "@/lib/api";
import { signOutEverywhere } from "@/lib/services/users";

/** Ends every session of a user (e.g. a lost phone). They can sign in again with their password. */
export const POST = route({ auth: ["super_admin", "admin"] }, async ({ user, params, ip }) =>
  signOutEverywhere(user, String(params.id), { ip }),
);
