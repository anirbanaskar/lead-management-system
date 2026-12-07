import { route } from "@/lib/api";
import { changeLeadStage } from "@/lib/services/leads";
import { stageChangeSchema } from "@/lib/validation/leads";

export const POST = route(
  { auth: ["super_admin", "admin"], body: stageChangeSchema },
  async ({ user, params, body, ip }) => changeLeadStage(user, String(params.id), body.stageId, body.reason, { ip }),
);
