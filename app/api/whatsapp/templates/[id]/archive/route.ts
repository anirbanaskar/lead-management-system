import { z } from "zod";
import { route } from "@/lib/api";
import { archiveTemplate } from "@/lib/services/wa-templates";

export const POST = route(
  { auth: ["super_admin", "admin"], body: z.object({ archived: z.boolean() }) },
  async ({ user, body, params }) => archiveTemplate(user, String(params.id), body.archived),
);
