import { route } from "@/lib/api";
import { setMetaPageActive } from "@/lib/services/integrations";
import { pagePatchSchema } from "@/lib/validation/integrations";

export const PATCH = route({ auth: ["super_admin"], body: pagePatchSchema }, async ({ user, params, body }) => {
  await setMetaPageActive(user, String(params.id), body.isActive);
  return { ok: true };
});
