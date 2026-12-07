import { route } from "@/lib/api";
import { reactivateUser } from "@/lib/services/users";

export const POST = route({ auth: ["super_admin", "admin"] }, async ({ user, params, ip }) => {
  await reactivateUser(user, String(params.id), { ip });
  return { ok: true };
});
