import { route } from "@/lib/api";
import { cancelImport } from "@/lib/services/imports";

export const POST = route({ auth: ["super_admin", "admin"] }, async ({ user, params }) => {
  await cancelImport(user, String(params.id));
  return { ok: true };
});
