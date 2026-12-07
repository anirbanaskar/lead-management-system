import { route } from "@/lib/api";
import { listSegmentMembers } from "@/lib/db/queries/whatsapp";
import { getSegmentView } from "@/lib/services/whatsapp";
import { membersQuerySchema } from "@/lib/validation/whatsapp";

/** Members of an uploaded segment, 50 per page. */
export const GET = route({ auth: "user", query: membersQuerySchema }, async ({ user, params, query }) => {
  const segment = await getSegmentView(user, String(params.id)); // visibility + access check
  if (segment.kind !== "upload") return { rows: [], total: 0 };
  return listSegmentMembers(segment.id, { page: query.page, pageSize: 50, q: query.q });
});
