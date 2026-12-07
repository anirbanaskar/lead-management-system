import { route } from "@/lib/api";
import { enforceRateLimit } from "@/lib/db/queries/rate-limits";
import { previewDesign } from "@/lib/services/wa-templates";
import { designPreviewSchema } from "@/lib/validation/whatsapp";

/** Renders a design (saved or being edited) with sample values → JPEG. */
export const POST = route({ auth: "user", body: designPreviewSchema }, async ({ user, body }) => {
  await enforceRateLimit(`wa-render:${user.id}`, 120);
  const jpeg = await previewDesign(user, body);
  return new Response(new Uint8Array(jpeg), { headers: { "content-type": "image/jpeg", "cache-control": "no-store" } });
});
