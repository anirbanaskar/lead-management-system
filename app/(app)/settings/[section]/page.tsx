import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TaxonomyManager } from "@/components/settings/taxonomy-manager";
import { requireRole } from "@/lib/auth/guards";
import { listTaxonomy } from "@/lib/db/queries/taxonomy";
import { canEditTaxonomy } from "@/lib/services/settings";
import { isTaxonomyKind, TAXONOMIES } from "@/lib/taxonomy";

export async function generateMetadata({ params }: PageProps<"/settings/[section]">): Promise<Metadata> {
  const { section } = await params;
  return { title: isTaxonomyKind(section) ? TAXONOMIES[section].label : "Settings" };
}

export default async function TaxonomyPage({ params }: PageProps<"/settings/[section]">) {
  const user = await requireRole("super_admin", "admin");
  const { section } = await params;
  if (!isTaxonomyKind(section)) notFound();

  const [rows, canEdit, stages] = await Promise.all([
    listTaxonomy(section, { includeInactive: true }),
    canEditTaxonomy(user, section),
    section === "call-statuses" ? listTaxonomy("stages") : Promise.resolve([]),
  ]);

  return (
    <TaxonomyManager
      kind={section}
      rows={rows}
      canEdit={canEdit}
      stages={stages.map((s) => ({ id: s.id, name: String(s.name), color: String(s.color) }))}
    />
  );
}
