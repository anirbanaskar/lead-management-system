import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CampaignComposer } from "@/components/whatsapp/campaign-composer";
import { requireUser } from "@/lib/auth/guards";
import { canUseWhatsApp, listSegmentViews } from "@/lib/services/whatsapp";
import { listTemplateViews } from "@/lib/services/wa-templates";

export const metadata: Metadata = { title: "New WhatsApp campaign" };

export default async function NewCampaignPage() {
  const user = await requireUser();
  if (!canUseWhatsApp(user)) redirect("/whatsapp");
  const [segments, templates] = await Promise.all([listSegmentViews(user), listTemplateViews(user)]);
  return (
    <CampaignComposer
      segments={segments.map((s) => ({ id: s.id, name: s.name, memberCount: s.memberCount }))}
      templates={templates.filter((t) => t.status === "approved")}
    />
  );
}
