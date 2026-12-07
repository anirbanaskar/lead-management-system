import { z } from "zod";
import { route } from "@/lib/api";
import { EXPORT_FORMATS } from "@/lib/exports/stream";
import { exportLeads } from "@/lib/services/exports";
import { leadFiltersSchema } from "@/lib/validation/leads";

const querySchema = leadFiltersSchema.extend({
  format: z.enum(EXPORT_FORMATS).default("csv").catch("csv"),
  /** Hand-picked rows (at most one page). Without it, everything matching the filters. */
  ids: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").filter((s) => z.uuid().safeParse(s).success) : null))
    .refine((v) => !v || v.length <= 500, "Select at most 500 leads, or export by filters."),
});

/**
 * GET /api/leads/export?format=csv|xlsx&…lead list filters[&ids=a,b,c]
 * Admins and the Super Admin, within their centres. Up to 50,000 rows; Sheets-backup columns.
 */
export const GET = route({ auth: ["super_admin", "admin"], query: querySchema }, async ({ user, query, ip }) => {
  const { format, ids, ...filters } = query;
  return exportLeads(user, filters, ids, format, ip);
});
