import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { DesignEditor } from "@/components/whatsapp/design-editor";
import { requireUser } from "@/lib/auth/guards";
import { getDesign } from "@/lib/db/queries/wa-campaigns";
import type { DesignLayer } from "@/lib/domain/wa-templates";
import { canManageTemplates } from "@/lib/services/wa-templates";

export const metadata: Metadata = { title: "Picture design" };

export default async function DesignPage({ params }: PageProps<"/whatsapp/designs/[id]">) {
  const user = await requireUser();
  if (!canManageTemplates(user)) redirect("/whatsapp");
  const d = await getDesign((await params).id);
  if (!d) notFound();
  return (
    <DesignEditor
      key={d.updatedAt.toISOString()}
      initial={{
        id: d.id,
        name: d.name,
        baseImageId: d.baseImageId,
        width: d.width,
        height: d.height,
        layers: d.layers as DesignLayer[],
      }}
    />
  );
}
