import { z } from "zod";
import { route } from "@/lib/api";
import { createLeadFilterSegment, listSegmentViews } from "@/lib/services/whatsapp";
import { leadFilterSegmentSchema } from "@/lib/validation/whatsapp";

/** Segments you can see (your own; Admins also their centres' users'; Super Admin all). */
export const GET = route(
  { auth: "user", query: z.object({ archived: z.enum(["1"]).optional().catch(undefined) }) },
  async ({ user, query }) => ({ segments: await listSegmentViews(user, query.archived === "1") }),
);

/** A segment from lead list filters: { name, query: "?program=…&centre=…" }. Uploads: /segments/upload. */
export const POST = route({ auth: "user", body: leadFilterSegmentSchema }, async ({ user, body, ip }) =>
  createLeadFilterSegment(user, body, ip),
);
