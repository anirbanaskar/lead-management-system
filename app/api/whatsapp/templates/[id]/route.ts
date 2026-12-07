import { route } from "@/lib/api";
import { getTemplateView, saveTemplate } from "@/lib/services/wa-templates";
import { templateInputSchema } from "@/lib/validation/whatsapp";

export const GET = route({ auth: "user" }, async ({ user, params }) => getTemplateView(user, String(params.id)));

/** Edit a draft or a rejected template (before resubmitting). */
export const PATCH = route(
  { auth: ["super_admin", "admin"], body: templateInputSchema },
  async ({ user, body, params, ip }) => saveTemplate(user, String(params.id), body, ip),
);
