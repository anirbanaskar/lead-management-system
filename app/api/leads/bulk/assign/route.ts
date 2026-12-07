import { route } from "@/lib/api";
import { assignLeads } from "@/lib/services/leads";
import { bulkAssignSchema } from "@/lib/validation/leads";

export const POST = route({ auth: ["super_admin", "admin"], body: bulkAssignSchema }, async ({ user, body, ip }) =>
  assignLeads(user, body.leadIds, body.mode === "user" ? { mode: "user", userId: body.userId } : { mode: body.mode }, {
    ip,
  }),
);
