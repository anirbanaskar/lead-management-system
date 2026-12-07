import { z } from "zod";
import { route } from "@/lib/api";
import { archiveDesign, getDesignView, saveDesign } from "@/lib/services/wa-templates";
import { designInputSchema } from "@/lib/validation/whatsapp";

export const GET = route({ auth: "user" }, async ({ user, params }) => getDesignView(user, String(params.id)));

/** Save the design, or { archived: true | false }. */
export const PATCH = route(
  { auth: ["super_admin", "admin"], body: z.union([designInputSchema, z.object({ archived: z.boolean() })]) },
  async ({ user, body, params, ip }) =>
    "archived" in body
      ? archiveDesign(user, String(params.id), body.archived)
      : saveDesign(user, String(params.id), body, ip),
);
