import { route } from "@/lib/api";
import { runImportChunk } from "@/lib/services/imports";

/** Imports the next chunk of rows and returns progress. The page calls this until `done`. */
export const maxDuration = 60;

export const POST = route({ auth: ["super_admin", "admin"] }, async ({ user, params, ip }) =>
  runImportChunk(user, String(params.id), { ip }),
);
