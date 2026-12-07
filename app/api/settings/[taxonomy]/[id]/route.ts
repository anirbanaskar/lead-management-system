import { z } from "zod";
import { route } from "@/lib/api";
import { diffObjects, writeAudit } from "@/lib/db/queries/audit";
import { getTaxonomyRow, updateTaxonomy } from "@/lib/db/queries/taxonomy";
import { isUniqueViolation } from "@/lib/db/sql";
import { withTransaction } from "@/lib/db/tx";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { assertCanEditTaxonomy } from "@/lib/services/settings";
import { isTaxonomyKind, TAXONOMIES } from "@/lib/taxonomy";
import { taxonomyUpdateSchema } from "@/lib/validation/taxonomy";

export const PATCH = route({ auth: ["super_admin", "admin"] }, async ({ params, req, user, ip }) => {
  const kind = String(params.taxonomy);
  const id = String(params.id);
  if (!isTaxonomyKind(kind) || !z.uuid().safeParse(id).success) throw notFound();
  await assertCanEditTaxonomy(user, kind);

  const parsed = taxonomyUpdateSchema(kind).safeParse(await req.json().catch(() => null));
  if (!parsed.success) throw badRequest("Please check the highlighted fields.", z.flattenError(parsed.error));
  const changes = parsed.data as Record<string, unknown>;

  const current = await getTaxonomyRow(kind, id);
  if (!current) throw notFound();

  // System rows (with a code) drive app logic: they can be renamed/recoloured, not switched off.
  if (current.code) {
    if (changes.isActive === false) {
      throw badRequest(`"${current.name}" is used by the system and can't be deactivated. You can rename it.`);
    }
    if (kind === "stages" && changes.kind !== undefined && changes.kind !== current.kind) {
      throw badRequest(`The type of the built-in "${current.name}" stage can't be changed.`);
    }
  }
  if (kind === "call-statuses") {
    const fu = (changes.requiresFollowUp ?? current.requiresFollowUp) as boolean;
    const term = (changes.isTerminal ?? current.isTerminal) as boolean;
    if (fu && term) throw badRequest("A status can't both need a follow-up and close the lead.");
  }

  try {
    const row = await withTransaction(async (tx) => {
      const updated = await updateTaxonomy(tx, kind, id, changes);
      await writeAudit(tx, {
        actorId: user.id,
        entityType: TAXONOMIES[kind].table,
        entityId: id,
        action: "update",
        diff: diffObjects(current, changes),
        ip,
      });
      return updated;
    });
    return { row };
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict(`A ${TAXONOMIES[kind].singular} with this name already exists.`);
    throw err;
  }
});
