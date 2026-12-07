import { z } from "zod";
import { route } from "@/lib/api";
import { scopeFor } from "@/lib/auth/roles";
import { findLeadByPhone } from "@/lib/db/queries/leads";
import { hitRateLimit } from "@/lib/db/queries/rate-limits";
import { leadInScope } from "@/lib/db/sql";
import { normalizePhone } from "@/lib/domain/phone";
import { tooManyRequests } from "@/lib/errors";

const Query = z.object({ phone: z.string().max(40), exclude: z.uuid().optional() });

/** Live duplicate check for the add/edit form. */
export const GET = route({ auth: "user", query: Query }, async ({ user, query }) => {
  // Generous, but stops anyone scripting it to enumerate phone numbers.
  const { hits } = await hitRateLimit(`check-phone:${user.id}`, 60);
  if (hits > 120) throw tooManyRequests("Too many lookups. Wait a minute.", 60);

  const n = normalizePhone(query.phone);
  if (!n.ok) return { valid: false, reason: n.reason, duplicate: null };
  const match = await findLeadByPhone(n.e164);
  if (!match || match.id === query.exclude) return { valid: true, e164: n.e164, duplicate: null };
  return {
    valid: true,
    e164: n.e164,
    duplicate: {
      id: match.id,
      fullName: match.fullName,
      stageName: match.stageName,
      assigneeName: match.assigneeName,
      centreName: match.centreName,
      createdAt: match.createdAt,
      canView: leadInScope(scopeFor(user), match),
    },
  };
});
