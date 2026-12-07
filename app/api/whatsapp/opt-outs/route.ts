import { route } from "@/lib/api";
import { addOptOuts } from "@/lib/services/wa-reports";
import { optOutAddSchema } from "@/lib/validation/whatsapp";

/** POST /api/whatsapp/opt-outs { phones, note } — add numbers to the opt-out list. */
export const POST = route({ auth: ["super_admin", "admin"], body: optOutAddSchema }, async ({ user, body, ip }) =>
  addOptOuts(user, body, ip),
);
