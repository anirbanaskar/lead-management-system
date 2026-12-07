import { route } from "@/lib/api";
import { removeOptOut } from "@/lib/services/wa-reports";
import { optOutRemoveSchema } from "@/lib/validation/whatsapp";

/** POST /api/whatsapp/opt-outs/remove { phone, reason } — the number may be messaged again (audited). */
export const POST = route({ auth: ["super_admin", "admin"], body: optOutRemoveSchema }, async ({ user, body, ip }) =>
  removeOptOut(user, body, ip),
);
