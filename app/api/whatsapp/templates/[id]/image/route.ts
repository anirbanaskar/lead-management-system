import { route } from "@/lib/api";
import { setTemplateImage } from "@/lib/services/wa-templates";
import { templateImageSchema } from "@/lib/validation/whatsapp";

/** Which picture an image template sends (same for everyone, or a personalised design). Local only. */
export const POST = route(
  { auth: ["super_admin", "admin"], body: templateImageSchema },
  async ({ user, body, params, ip }) => setTemplateImage(user, String(params.id), body, ip),
);
