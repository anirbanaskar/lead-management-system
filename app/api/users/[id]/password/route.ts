import { route } from "@/lib/api";
import { setPassword } from "@/lib/services/users";
import { setPasswordSchema } from "@/lib/validation/users";

/** Manager sets a new password; the user is signed out everywhere. */
export const POST = route(
  { auth: ["super_admin", "admin"], body: setPasswordSchema },
  async ({ user, params, body, ip }) => {
    await setPassword(user, String(params.id), body.password, { ip });
    return { ok: true };
  },
);
