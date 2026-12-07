import { route } from "@/lib/api";
import { listAssignmentRules, upsertAssignmentRule } from "@/lib/db/queries/assignment";
import { writeAudit } from "@/lib/db/queries/audit";
import { withTransaction } from "@/lib/db/tx";
import { notFound } from "@/lib/errors";
import { assertAssignableCaller, assertCentreAllowed } from "@/lib/services/access";
import { ruleSchema } from "@/lib/validation/assignment-rules";

export const PATCH = route({ auth: ["super_admin", "admin"], body: ruleSchema }, async ({ params, body, user, ip }) => {
  const id = String(params.id);
  const existing = (await listAssignmentRules()).find((r) => r.id === id);
  if (!existing) throw notFound("Rule not found.");
  if (user.role === "admin") {
    assertCentreAllowed(user, existing.centreId);
    assertCentreAllowed(user, body.centreId);
  }
  for (const m of body.memberIds) await assertAssignableCaller(user, m);
  await withTransaction(async (tx) => {
    await upsertAssignmentRule(tx, id, body, user.id);
    await writeAudit(tx, {
      actorId: user.id,
      entityType: "assignment_rule",
      entityId: id,
      action: "update",
      diff: body,
      ip,
    });
  });
  return { id };
});
