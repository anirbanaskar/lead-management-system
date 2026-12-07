import { route } from "@/lib/api";
import { listAccess } from "@/lib/services/whatsapp";

/** Users whose WhatsApp access you may change (Super Admin: everyone; Admins: their centres' Callers). */
export const GET = route({ auth: ["super_admin", "admin"] }, async ({ user }) => ({ users: await listAccess(user) }));
