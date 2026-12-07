import { route } from "@/lib/api";
import { scopeFor } from "@/lib/auth/roles";
import { listCalls, resolveCallRange } from "@/lib/db/queries/calls-report";
import { istDateStamp } from "@/lib/exports/stream";
import { logCall } from "@/lib/services/calls";
import { callFiltersSchema, logCallSchema } from "@/lib/validation/calls";

/**
 * Calls report (Admins): calls in an IST date range (default: last 7 days), newest first,
 * scoped to the Admin's centres. Same filters as /calls and /api/calls/export.
 */
export const GET = route({ auth: ["super_admin", "admin"], query: callFiltersSchema }, async ({ user, query }) => {
  const range = resolveCallRange(query, istDateStamp());
  const { rows, summary } = await listCalls(scopeFor(user), query, range);
  return { ...range, rows, summary, page: query.page, pageSize: query.pageSize };
});

/**
 * Log a call (status + remarks + follow-up). Idempotent on clientCallId.
 * Contract documented in README → "Calls API" (also used by the future Android app).
 */
export const POST = route({ auth: "user", body: logCallSchema }, async ({ user, body, ip }) =>
  logCall(user, body, { ip }),
);
