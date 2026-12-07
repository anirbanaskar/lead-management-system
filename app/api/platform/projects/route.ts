import { route } from "@/lib/api";
import { createProject, listAllProjects } from "@/lib/services/projects";
import { createProjectSchema } from "@/lib/validation/projects";

/** Super Admin: every client project on this install. */
export const GET = route({ auth: ["super_admin"] }, async ({ user }) => ({ projects: await listAllProjects(user) }));

/** Super Admin: new client project with its first Admin. */
export const POST = route({ auth: ["super_admin"], body: createProjectSchema }, async ({ user, body, ip }) =>
  createProject(user, body, { ip }),
);
