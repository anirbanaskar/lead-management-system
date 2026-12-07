import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { TemplateBuilder } from "@/components/whatsapp/template-builder";
import { TemplateView } from "@/components/whatsapp/template-view";
import { requireUser } from "@/lib/auth/guards";
import { HttpError } from "@/lib/errors";
import { canUseWhatsApp } from "@/lib/services/whatsapp";
import { canManageTemplates, getTemplateView, listDesignViews } from "@/lib/services/wa-templates";

export const metadata: Metadata = { title: "WhatsApp template" };

export default async function TemplatePage({ params }: PageProps<"/whatsapp/templates/[id]">) {
  const user = await requireUser();
  if (!canUseWhatsApp(user)) redirect("/whatsapp");
  const t = await getTemplateView(user, (await params).id).catch((err) => {
    if (err instanceof HttpError && err.status === 404) notFound();
    throw err;
  });
  const manage = canManageTemplates(user);
  const designs = manage ? (await listDesignViews(user)).map((d) => ({ id: d.id, name: d.name })) : [];
  const editable = manage && !t.imported && (t.status === "draft" || t.status === "rejected");

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/whatsapp/templates"
        className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden /> Templates
      </Link>
      <h2 className="text-xl font-semibold">
        {t.name} <span className="text-muted-foreground text-sm font-normal">({t.language})</span>
      </h2>
      {editable ? (
        <TemplateBuilder key={t.updatedAt.toISOString()} initial={t} designs={designs} />
      ) : (
        <TemplateView t={t} designs={designs} canManage={manage} />
      )}
    </div>
  );
}
