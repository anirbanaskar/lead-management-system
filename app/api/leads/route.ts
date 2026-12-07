import { route } from "@/lib/api";
import { scopeFor } from "@/lib/auth/roles";
import { listLeads } from "@/lib/db/queries/leads";
import { createLead } from "@/lib/services/leads";
import { createLeadSchema, leadFiltersSchema } from "@/lib/validation/leads";

/** Scoped, filtered, paginated lead list. Callers only ever get their own leads. */
export const GET = route({ auth: "user", query: leadFiltersSchema }, async ({ user, query }) => {
  const { rows, total } = await listLeads(scopeFor(user), query);
  return { rows, total, page: query.page, pageSize: query.pageSize };
});

export const POST = route({ auth: "user", body: createLeadSchema }, async ({ user, body, ip }) =>
  createLead(user, body, { ip }),
);
