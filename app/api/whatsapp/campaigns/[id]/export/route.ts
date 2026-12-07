import { z } from "zod";
import { route } from "@/lib/api";
import { EXPORT_FORMATS } from "@/lib/exports/stream";
import { exportCampaignReport } from "@/lib/services/wa-reports";
import { campaignReportQuerySchema } from "@/lib/validation/whatsapp";

const querySchema = campaignReportQuerySchema
  .omit({ page: true })
  .extend({ format: z.enum(EXPORT_FORMATS).default("csv").catch("csv") });

/** GET /api/whatsapp/campaigns/:id/export?format=csv|xlsx&show=&q= — per-recipient report (campaign visibility rules). */
export const GET = route({ auth: "user", query: querySchema }, async ({ user, query, params, ip }) => {
  const { format, ...filters } = query;
  return exportCampaignReport(user, String(params.id), filters, format, ip);
});
