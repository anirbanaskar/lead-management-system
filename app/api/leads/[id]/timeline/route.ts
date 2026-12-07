import { route } from "@/lib/api";
import { getLeadDetail, getLeadTimeline } from "@/lib/db/queries/leads";
import { assertLeadVisible } from "@/lib/services/leads";

export const GET = route({ auth: "user" }, async ({ user, params }) => {
  const id = String(params.id);
  await assertLeadVisible(user, await getLeadDetail(id).catch(() => null));
  return { items: await getLeadTimeline(id) };
});
