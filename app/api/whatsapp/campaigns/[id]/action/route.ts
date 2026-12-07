import { route } from "@/lib/api";
import { campaignAction } from "@/lib/services/wa-campaigns";
import { campaignActionSchema } from "@/lib/validation/whatsapp";

/** { action: "pause" | "resume" | "cancel" }. */
export const POST = route({ auth: "user", body: campaignActionSchema }, async ({ user, body, params, ip }) =>
  campaignAction(user, String(params.id), body.action, ip),
);
