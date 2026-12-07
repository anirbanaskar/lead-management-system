import { route } from "@/lib/api";
import { getCampaignView, saveCampaign } from "@/lib/services/wa-campaigns";
import { campaignInputSchema } from "@/lib/validation/whatsapp";

export const GET = route({ auth: "user" }, async ({ user, params }) => getCampaignView(user, String(params.id)));

/** Edit a draft. */
export const PATCH = route({ auth: "user", body: campaignInputSchema }, async ({ user, body, params, ip }) =>
  saveCampaign(user, String(params.id), body, ip),
);
