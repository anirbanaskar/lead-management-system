import { route } from "@/lib/api";
import { enforceRateLimit } from "@/lib/db/queries/rate-limits";
import { getImage, getMessageForMedia, getTemplate } from "@/lib/db/queries/wa-campaigns";
import { renderDesignById } from "@/lib/services/wa-templates";
import { getChatMessageForMedia } from "@/lib/db/queries/wa-chat";
import { withProject } from "@/lib/db/pool";
import { firstProjectId } from "@/lib/jobs/projects";
import { readMediaToken, type MediaToken } from "@/lib/whatsapp/images";

/**
 * Header picture of one campaign message (or a template sent from a chat), fetched by Meta when it
 * delivers the message. Public, but only with a signed token for that exact message, valid 7 days.
 * Personalised pictures are rendered on request (nothing is stored per recipient).
 */
export const GET = route({ auth: "public" }, async ({ params, ip }) => {
  await enforceRateLimit(`wa-media:${ip ?? "unknown"}`, 1200);
  const tok = readMediaToken(String(params.token));
  const notFound = () => new Response("Not found", { status: 404 });
  if (!tok) return notFound();
  const projectId = tok.projectId ?? (await firstProjectId());
  if (!projectId) return notFound();
  return withProject(projectId, () => picture(tok));
});

async function picture(tok: MediaToken): Promise<Response> {
  const notFound = () => new Response("Not found", { status: 404 });
  const m = tok.kind === "campaign" ? await getMessageForMedia(tok.id) : await getChatMessageForMedia(tok.id);
  const t = m && (await getTemplate(m.templateId));
  if (!m || !t) return notFound();

  let bytes: Buffer;
  let type = "image/jpeg";
  if (t.headerImageMode === "dynamic" && t.designId) {
    bytes = await renderDesignById(t.designId, m.vars);
  } else if (t.headerImageMode === "static" && t.headerImageId) {
    const img = await getImage(t.headerImageId);
    if (!img) return notFound();
    bytes = img.bytes;
    type = img.mime;
  } else return notFound();
  return new Response(new Uint8Array(bytes), {
    headers: { "content-type": type, "content-length": String(bytes.length), "cache-control": "public, max-age=86400" },
  });
}
