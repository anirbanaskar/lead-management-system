import { route } from "@/lib/api";
import { badRequest } from "@/lib/errors";
import { MAX_IMPORT_BYTES } from "@/lib/import/read-file";
import { createUploadSegment, previewSegmentUpload } from "@/lib/services/whatsapp";
import { segmentNameSchema } from "@/lib/validation/whatsapp";

/**
 * multipart/form-data: file (.csv / .xlsx), mode = "preview" | "create", and for create:
 * name, phoneColumn, nameColumn (optional). Preview saves nothing.
 */
export const POST = route({ auth: "user" }, async ({ req, user, ip }) => {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_IMPORT_BYTES + 64 * 1024) throw badRequest("Files up to 10 MB can be uploaded.");
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw badRequest("Upload the file as multipart/form-data.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Choose a file to upload.");
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" && v.trim() ? v.trim() : null;
  };
  const upload = { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) };

  if (str("mode") === "create") {
    const name = segmentNameSchema.safeParse(str("name") ?? "");
    if (!name.success) throw badRequest(name.error.issues[0].message);
    const phoneColumn = str("phoneColumn");
    if (!phoneColumn) throw badRequest("Pick the column that has the phone numbers.");
    return createUploadSegment(user, upload, { name: name.data, phoneColumn, nameColumn: str("nameColumn") }, ip);
  }
  return previewSegmentUpload(user, upload, {
    phoneColumn: str("phoneColumn"),
    nameColumn: form.has("nameColumn") ? str("nameColumn") : undefined,
  });
});
