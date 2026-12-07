import { route } from "@/lib/api";
import { homePathFor } from "@/lib/auth/roles";
import { switchProject } from "@/lib/services/projects";
import { switchProjectSchema } from "@/lib/validation/projects";

/** Super Admin: open a project (null = back to the project list). */
export const POST = route({ auth: ["super_admin"], body: switchProjectSchema }, async ({ user, body }) => {
  await switchProject(user, body.projectId);
  return { redirectTo: body.projectId ? homePathFor(user.role) : "/platform" };
});
