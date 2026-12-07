import { route } from "@/lib/api";
import { saveForm } from "@/lib/services/integrations";
import { formPatchSchema } from "@/lib/validation/integrations";

export const PATCH = route({ auth: ["super_admin"], body: formPatchSchema }, async ({ user, params, body }) => {
  await saveForm(user, String(params.id), body);
  return { ok: true };
});
