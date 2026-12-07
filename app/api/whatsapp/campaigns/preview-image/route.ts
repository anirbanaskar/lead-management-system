import { z } from "zod";
import { route } from "@/lib/api";
import { enforceRateLimit } from "@/lib/db/queries/rate-limits";
import { notFound } from "@/lib/errors";
import { getTemplateView, readImage, renderDesignById } from "@/lib/services/wa-templates";

/** The picture one recipient would get (composer preview). */
export const POST = route(
  {
    auth: "user",
    body: z.object({ templateId: z.uuid(), fields: z.record(z.string(), z.string().max(500)).default({}) }),
  },
  async ({ user, body }) => {
    await enforceRateLimit(`wa-render:${user.id}`, 120);
    const t = await getTemplateView(user, body.templateId);
    let bytes: Buffer;
    let type = "image/jpeg";
    if (t.headerImageMode === "dynamic" && t.designId) bytes = await renderDesignById(t.designId, body.fields);
    else if (t.headerImageMode === "static" && t.headerImageId) {
      const img = await readImage(user, t.headerImageId);
      bytes = img.bytes;
      type = img.mime;
    } else throw notFound("This template has no picture.");
    return new Response(new Uint8Array(bytes), { headers: { "content-type": type, "cache-control": "no-store" } });
  },
);
