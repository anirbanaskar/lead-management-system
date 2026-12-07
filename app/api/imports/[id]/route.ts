import { route } from "@/lib/api";
import { loadJob } from "@/lib/services/imports";

export const GET = route({ auth: ["super_admin", "admin"] }, async ({ user, params }) => ({
  job: await loadJob(user, String(params.id)),
}));
