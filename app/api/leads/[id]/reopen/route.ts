import { z } from "zod";
import { route } from "@/lib/api";
import { reopenLead } from "@/lib/services/calls";

const Body = z.object({
  note: z
    .string()
    .trim()
    .max(1000)
    .nullish()
    .transform((v) => v || null),
});

/** Reopen a closed lead (Admins, or the Caller who owns it). History is kept. */
export const POST = route({ auth: "user", body: Body }, async ({ user, params, body, ip }) =>
  reopenLead(user, String(params.id), body.note, { ip }),
);
