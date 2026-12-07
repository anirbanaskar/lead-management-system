import { route } from "@/lib/api";
import { optOutLead } from "@/lib/services/wa-reports";

/** POST /api/leads/:id/whatsapp-opt-out — stop WhatsApp campaign messages to this lead's number. */
export const POST = route({ auth: "user" }, async ({ user, params, ip }) => optOutLead(user, String(params.id), ip));
