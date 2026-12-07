import { route } from "@/lib/api";
import { notFound } from "@/lib/errors";
import { getChatMedia } from "@/lib/services/wa-chat";

const SAFE_INLINE = /^(image\/(jpeg|png|webp|gif)|video\/mp4|audio\/(ogg|mpeg|aac|mp4|amr)|application\/pdf)$/;

/**
 * GET /api/whatsapp/chats/media/:inboundId — a picture / document / voice note someone sent.
 * Only types browsers show safely open inline; everything else downloads (never rendered as HTML).
 */
export const GET = route({ auth: "user" }, async ({ user, params }) => {
  const id = String(params.id);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("File not found.");
  const f = await getChatMedia(user, id);
  const mime = f.mime.split(";")[0].trim().toLowerCase();
  const inline = SAFE_INLINE.test(mime);
  const name = (f.name ?? `whatsapp-file`).replace(/[^\w.\- ]+/g, "_").slice(0, 100);
  return new Response(new Uint8Array(f.bytes), {
    headers: {
      "content-type": inline ? mime : "application/octet-stream",
      "content-length": String(f.bytes.length),
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=3600",
    },
  });
});
