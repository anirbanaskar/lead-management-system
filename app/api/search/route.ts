import { z } from "zod";
import { route } from "@/lib/api";
import { scopeFor } from "@/lib/auth/roles";
import { searchLeads } from "@/lib/db/queries/leads";

const Query = z.object({ q: z.string().trim().min(2).max(100) });

/** Header search: name, mobile (any format, partial) or email. Respects role scope. */
export const GET = route({ auth: "user", query: Query }, async ({ user, query }) => ({
  results: await searchLeads(scopeFor(user), query.q, 8),
}));
