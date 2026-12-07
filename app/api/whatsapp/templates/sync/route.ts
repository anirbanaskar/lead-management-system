import { route } from "@/lib/api";
import { syncTemplates } from "@/lib/services/wa-templates";

/** Pull statuses and templates made in WhatsApp Manager. */
export const POST = route({ auth: ["super_admin", "admin"] }, async ({ user, ip }) => syncTemplates(user, ip));
