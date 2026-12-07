import { route } from "@/lib/api";
import { changeAccess } from "@/lib/services/whatsapp";
import { waAccessSchema } from "@/lib/validation/whatsapp";

/** Grant / remove WhatsApp access and set the daily message limit (null = no limit). */
export const PATCH = route(
  { auth: ["super_admin", "admin"], body: waAccessSchema },
  async ({ user, body, params, ip }) => changeAccess(user, String(params.userId), body, ip),
);
