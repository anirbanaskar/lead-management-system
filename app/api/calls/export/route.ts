import { z } from "zod";
import { route } from "@/lib/api";
import { EXPORT_FORMATS } from "@/lib/exports/stream";
import { exportCalls } from "@/lib/services/exports";
import { callFiltersSchema } from "@/lib/validation/calls";

const querySchema = callFiltersSchema.extend({ format: z.enum(EXPORT_FORMATS).default("csv").catch("csv") });

/** GET /api/calls/export?format=csv|xlsx&from=&to=&by=&centre=&status=&connected= (Admins). */
export const GET = route({ auth: ["super_admin", "admin"], query: querySchema }, async ({ user, query, ip }) => {
  const { format, ...filters } = query;
  return exportCalls(user, filters, format, ip);
});
