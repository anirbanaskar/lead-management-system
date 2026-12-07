import { route } from "@/lib/api";
import { previewImport } from "@/lib/services/imports";

export const GET = route({ auth: ["super_admin", "admin"] }, async ({ user, params }) =>
  previewImport(user, String(params.id)),
);
