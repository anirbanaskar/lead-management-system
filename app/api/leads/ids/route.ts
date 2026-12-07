import { route } from "@/lib/api";
import { scopeFor } from "@/lib/auth/roles";
import { listLeadIds } from "@/lib/db/queries/leads";
import { leadFiltersSchema } from "@/lib/validation/leads";

/** Ids of all leads matching the current filters (max 500), for "select all matching". */
export const GET = route({ auth: ["super_admin", "admin"], query: leadFiltersSchema }, async ({ user, query }) => ({
  ids: await listLeadIds(scopeFor(user), query, 500),
}));
