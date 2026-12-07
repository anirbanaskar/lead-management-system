import { route } from "@/lib/api";
import { getWaSettings, saveWaSettings } from "@/lib/services/whatsapp";
import { waAccountSchema } from "@/lib/validation/whatsapp";

/** WhatsApp connection and the account's on/off switch (Super Admin). The token is never returned. */
export const GET = route({ auth: ["super_admin"] }, async () => getWaSettings());

export const PATCH = route({ auth: ["super_admin"], body: waAccountSchema }, async ({ user, body, ip }) =>
  saveWaSettings(user, body, ip),
);
