import { route } from "@/lib/api";
import { startFullResync } from "@/lib/services/sheets-sync";

/** Rebuilds every tab from the database. Super Admin only (it rewrites the whole spreadsheet). */
export const POST = route({ auth: ["super_admin"] }, async ({ user }) => startFullResync(user));
