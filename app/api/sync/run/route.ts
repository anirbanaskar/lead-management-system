import { route } from "@/lib/api";
import { syncNow } from "@/lib/services/sheets-sync";

export const POST = route({ auth: ["super_admin", "admin"] }, async ({ user }) => syncNow(user));
