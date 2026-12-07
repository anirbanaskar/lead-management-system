import { route } from "@/lib/api";
import { writeAudit } from "@/lib/db/queries/audit";
import { reorderTaxonomy } from "@/lib/db/queries/taxonomy";
import { withTransaction } from "@/lib/db/tx";
import { notFound } from "@/lib/errors";
import { assertCanEditTaxonomy } from "@/lib/services/settings";
import { isTaxonomyKind, TAXONOMIES } from "@/lib/taxonomy";
import { reorderSchema } from "@/lib/validation/taxonomy";

export const POST = route(
  { auth: ["super_admin", "admin"], body: reorderSchema },
  async ({ params, body, user, ip }) => {
    const kind = String(params.taxonomy);
    if (!isTaxonomyKind(kind)) throw notFound();
    await assertCanEditTaxonomy(user, kind);
    await withTransaction(async (tx) => {
      await reorderTaxonomy(tx, kind, body.ids);
      await writeAudit(tx, {
        actorId: user.id,
        entityType: TAXONOMIES[kind].table,
        action: "reorder",
        diff: { ids: body.ids },
        ip,
      });
    });
    return { ok: true };
  },
);
