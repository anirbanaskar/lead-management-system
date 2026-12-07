import { route } from "@/lib/api";
import { listAssignmentRules, upsertAssignmentRule } from "@/lib/db/queries/assignment";
import { writeAudit } from "@/lib/db/queries/audit";
import { withTransaction } from "@/lib/db/tx";
import { assertAssignableCaller, assertCentreAllowed } from "@/lib/services/access";
import { ruleSchema } from "@/lib/validation/assignment-rules";

export const GET = route({ auth: ["super_admin", "admin"] }, async () => ({ rules: await listAssignmentRules() }));

export const POST = route({ auth: ["super_admin", "admin"], body: ruleSchema }, async ({ body, user, ip }) => {
  if (user.role === "admin") assertCentreAllowed(user, body.centreId);
  for (const id of body.memberIds) await assertAssignableCaller(user, id);
  const id = await withTransaction(async (tx) => {
    const ruleId = await upsertAssignmentRule(tx, null, body, user.id);
    await writeAudit(tx, {
      actorId: user.id,
      entityType: "assignment_rule",
      entityId: ruleId,
      action: "create",
      diff: body,
      ip,
    });
    return ruleId;
  });
  return { id };
});
