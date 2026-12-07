import { z } from "zod";
import { route } from "@/lib/api";
import { listTemplateViews, saveTemplate } from "@/lib/services/wa-templates";
import { templateInputSchema } from "@/lib/validation/whatsapp";

/** Admins / Super Admin: every template. Callers: approved ones only. */
export const GET = route(
  { auth: "user", query: z.object({ archived: z.enum(["1"]).optional().catch(undefined) }) },
  async ({ user, query }) => ({ templates: await listTemplateViews(user, query.archived === "1") }),
);

/** New draft. Returns { id, errors, warnings } — submitting checks everything. */
export const POST = route({ auth: ["super_admin", "admin"], body: templateInputSchema }, async ({ user, body, ip }) =>
  saveTemplate(user, null, body, ip),
);
