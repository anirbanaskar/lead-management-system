import { route } from "@/lib/api";
import { listImportJobs } from "@/lib/db/queries/imports";
import { badRequest } from "@/lib/errors";
import { MAX_IMPORT_BYTES } from "@/lib/import/read-file";
import { createImport } from "@/lib/services/imports";

const ADMINS = ["super_admin", "admin"] as const;

export const GET = route({ auth: ADMINS }, async ({ user }) => ({
  jobs: await listImportJobs(user.role === "super_admin" ? null : user.id),
}));

/** multipart/form-data: file (.csv / .xlsx), optional sheet (when the workbook has several). */
export const POST = route({ auth: ADMINS }, async ({ req, user }) => {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_IMPORT_BYTES + 64 * 1024) throw badRequest("Files up to 10 MB can be imported.");
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw badRequest("Upload the file as multipart/form-data.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Choose a file to upload.");
  const sheet = form.get("sheet");
  return createImport(
    user,
    { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) },
    typeof sheet === "string" && sheet ? sheet : null,
  );
});
