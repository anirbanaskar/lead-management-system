import { route } from "@/lib/api";
import { launchCampaign } from "@/lib/services/wa-campaigns";
import { launchSchema } from "@/lib/validation/whatsapp";

/** Send now, or schedule: { when: "now" | "2026-12-08T10:00:00+05:30" }. */
export const POST = route({ auth: "user", body: launchSchema }, async ({ user, body, params, ip }) =>
  launchCampaign(user, String(params.id), body.when, ip),
);
