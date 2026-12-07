import { route } from "@/lib/api";
import { deactivateUser } from "@/lib/services/users";
import { deactivateSchema } from "@/lib/validation/users";

/** Soft delete. A Caller's open leads must be reassigned (chosen Caller or round-robin). */
export const POST = route(
  { auth: ["super_admin", "admin"], body: deactivateSchema },
  async ({ user, params, body, ip }) => deactivateUser(user, String(params.id), body, { ip }),
);
