import { route } from "@/lib/api";
import { readImage } from "@/lib/services/wa-templates";

export const GET = route({ auth: "user" }, async ({ user, params }) => {
  const img = await readImage(user, String(params.id));
  return new Response(new Uint8Array(img.bytes), {
    headers: { "content-type": img.mime, "cache-control": "private, max-age=86400, immutable" },
  });
});
