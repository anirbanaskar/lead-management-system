import { route } from "@/lib/api";
import { submitTemplate } from "@/lib/services/wa-templates";

/** Send a draft (or a fixed rejected template) to Meta for review. */
export const POST = route({ auth: ["super_admin", "admin"] }, async ({ user, params, ip }) =>
  submitTemplate(user, String(params.id), ip),
);
