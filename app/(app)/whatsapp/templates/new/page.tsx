import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TemplateBuilder } from "@/components/whatsapp/template-builder";
import { requireUser } from "@/lib/auth/guards";
import { canManageTemplates, listDesignViews } from "@/lib/services/wa-templates";

export const metadata: Metadata = { title: "New WhatsApp template" };

export default async function NewTemplatePage() {
  const user = await requireUser();
  if (!canManageTemplates(user)) redirect("/whatsapp/templates");
  const designs = await listDesignViews(user);
  return <TemplateBuilder designs={designs.map((d) => ({ id: d.id, name: d.name }))} />;
}
