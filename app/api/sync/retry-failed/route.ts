import { route } from "@/lib/api";
import { retryFailed } from "@/lib/services/sheets-sync";

export const POST = route({ auth: ["super_admin", "admin"] }, async ({ user }) => retryFailed(user));
