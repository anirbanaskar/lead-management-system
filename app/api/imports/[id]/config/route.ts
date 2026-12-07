import { route } from "@/lib/api";
import { configureImport } from "@/lib/services/imports";
import { importConfigSchema } from "@/lib/validation/imports";

/** Column mapping, defaults, duplicate handling and value mapping. Allowed until the import starts. */
export const POST = route(
  { auth: ["super_admin", "admin"], body: importConfigSchema },
  async ({ user, params, body }) => {
    await configureImport(user, String(params.id), body);
    return { ok: true };
  },
);
