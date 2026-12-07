import { route } from "@/lib/api";
import { listCampaignViews, saveCampaign } from "@/lib/services/wa-campaigns";
import { campaignInputSchema } from "@/lib/validation/whatsapp";

/** Campaigns you can see: your own; Admins also their centres' users'; Super Admin all. */
export const GET = route({ auth: "user" }, async ({ user }) => ({ campaigns: await listCampaignViews(user) }));

/** New draft campaign. */
export const POST = route({ auth: "user", body: campaignInputSchema }, async ({ user, body, ip }) =>
  saveCampaign(user, null, body, ip),
);
