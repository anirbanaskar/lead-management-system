import { z } from "zod";
import { route } from "@/lib/api";
import { writeAudit } from "@/lib/db/queries/audit";
import { insertTaxonomy, listTaxonomy } from "@/lib/db/queries/taxonomy";
import { isUniqueViolation } from "@/lib/db/sql";
import { withTransaction } from "@/lib/db/tx";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { assertCanEditTaxonomy } from "@/lib/services/settings";
import { isTaxonomyKind, TAXONOMIES, type TaxonomyKind } from "@/lib/taxonomy";
import { taxonomyCreateSchema } from "@/lib/validation/taxonomy";

function kindOf(param: string | string[]): TaxonomyKind {
  const k = String(param);
  if (!isTaxonomyKind(k)) throw notFound();
  return k;
}

export const GET = route({ auth: "user" }, async ({ params, req }) => {
  const kind = kindOf(params.taxonomy);
  const includeInactive = req.nextUrl.searchParams.get("all") === "1";
  return { rows: await listTaxonomy(kind, { includeInactive }) };
});

export const POST = route({ auth: ["super_admin", "admin"] }, async ({ params, req, user, ip }) => {
  const kind = kindOf(params.taxonomy);
  await assertCanEditTaxonomy(user, kind);
  const parsed = taxonomyCreateSchema(kind).safeParse(await req.json().catch(() => null));
  if (!parsed.success) throw badRequest("Please check the highlighted fields.", z.flattenError(parsed.error));
  try {
    const row = await withTransaction(async (tx) => {
      const created = await insertTaxonomy(tx, kind, parsed.data, user.id);
      await writeAudit(tx, {
        actorId: user.id,
        entityType: TAXONOMIES[kind].table,
        entityId: created.id,
        action: "create",
        diff: parsed.data,
        ip,
      });
      return created;
    });
    return { row };
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict(`A ${TAXONOMIES[kind].singular} with this name already exists.`);
    throw err;
  }
});
