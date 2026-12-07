import { route } from "@/lib/api";
import { badRequest } from "@/lib/errors";
import { uploadImage } from "@/lib/services/wa-templates";
import { MAX_IMAGE_BYTES } from "@/lib/whatsapp/images";

/** multipart/form-data: file (JPEG / PNG ≤ 5 MB). For template pictures and design backgrounds. */
export const POST = route({ auth: ["super_admin", "admin"] }, async ({ req, user }) => {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES + 64 * 1024)
    throw badRequest("WhatsApp images can be at most 5 MB.");
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw badRequest("Upload the picture as multipart/form-data.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Choose a picture.");
  return uploadImage(user, { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) });
});
