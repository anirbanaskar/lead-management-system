import { route } from "@/lib/api";
import { previewCampaign } from "@/lib/services/wa-campaigns";
import { campaignInputSchema } from "@/lib/validation/whatsapp";

/** Recipients, opt-outs, cost, limits and three sample messages — nothing is saved or sent. */
export const POST = route(
  { auth: "user", body: campaignInputSchema.pick({ segmentId: true, templateId: true, mapping: true }) },
  async ({ user, body }) => previewCampaign(user, body),
);
