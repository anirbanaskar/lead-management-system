import { route } from "@/lib/api";
import { assignLeads } from "@/lib/services/leads";
import { assignSchema } from "@/lib/validation/leads";

export const POST = route({ auth: ["super_admin", "admin"], body: assignSchema }, async ({ user, params, body, ip }) =>
  assignLeads(
    user,
    [String(params.id)],
    body.assignTo === "unassigned" ? { mode: "unassign" } : { mode: "user", userId: body.assignTo },
    { ip },
  ),
);
