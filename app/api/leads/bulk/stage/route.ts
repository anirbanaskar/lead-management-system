import { route } from "@/lib/api";
import { bulkChangeStage } from "@/lib/services/leads";
import { bulkStageSchema } from "@/lib/validation/leads";

export const POST = route({ auth: ["super_admin", "admin"], body: bulkStageSchema }, async ({ user, body, ip }) =>
  bulkChangeStage(user, body.leadIds, body.stageId, { ip }),
);
