import { route } from "@/lib/api";
import { updateProject } from "@/lib/services/projects";
import { updateProjectSchema } from "@/lib/validation/projects";

/** Super Admin: rename, deactivate (signs its people out, keeps the data) or reactivate. */
export const PATCH = route({ auth: ["super_admin"], body: updateProjectSchema }, async ({ user, body, params, ip }) => {
  await updateProject(user, String(params.id), body, { ip });
  return { ok: true };
});
