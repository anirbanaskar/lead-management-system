import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FileText, ImageIcon, Plus, Sparkles } from "lucide-react";
import { SyncTemplatesButton } from "@/components/whatsapp/sync-templates-button";
import { TemplateStatusBadge } from "@/components/whatsapp/template-status";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireUser } from "@/lib/auth/guards";
import { fmtDate } from "@/lib/format";
import { canUseWhatsApp } from "@/lib/services/whatsapp";
import { canManageTemplates, listTemplateViews } from "@/lib/services/wa-templates";

export const metadata: Metadata = { title: "WhatsApp templates" };

export default async function TemplatesPage({ searchParams }: PageProps<"/whatsapp/templates">) {
  const user = await requireUser();
  if (!canUseWhatsApp(user)) redirect("/whatsapp");
  const archived = (await searchParams).archived === "1";
  const manage = canManageTemplates(user);
  const templates = await listTemplateViews(user, archived);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-muted-foreground max-w-2xl text-sm">
          {manage
            ? "Every bulk WhatsApp message uses a template Meta has approved. Write one here and submit it, or sync ones made in WhatsApp Manager."
            : "Templates approved by Meta that you can send. Ask an Admin for a new one."}
        </p>
        {manage && (
          <div className="flex flex-wrap gap-2">
            <SyncTemplatesButton />
            <Button size="lg" render={<Link href="/whatsapp/templates/new" />}>
              <Plus aria-hidden /> New template
            </Button>
          </div>
        )}
      </div>
      {manage && (
        <div className="flex gap-2">
          <Button size="sm" variant={archived ? "outline" : "secondary"} render={<Link href="/whatsapp/templates" />}>
            Active
          </Button>
          <Button
            size="sm"
            variant={archived ? "secondary" : "outline"}
            render={<Link href="/whatsapp/templates?archived=1" />}
          >
            Archived
          </Button>
        </div>
      )}
      {templates.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-lg border p-10 text-center text-sm">
          <FileText className="size-6" aria-hidden />
          {manage ? "No templates yet." : "No approved templates yet."}
        </div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Template</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden sm:table-cell">Category</TableHead>
                <TableHead className="hidden md:table-cell">Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {templates.map((t) => (
                <TableRow key={t.id}>
                  <TableCell>
                    <Link href={`/whatsapp/templates/${t.id}`} className="font-medium hover:underline">
                      {t.name}
                    </Link>
                    <span className="text-muted-foreground ml-1 text-xs">({t.language})</span>
                    <div className="text-muted-foreground flex items-center gap-1 text-xs">
                      {t.headerType === "image" &&
                        (t.headerImageMode === "dynamic" ? (
                          <>
                            <Sparkles className="size-3" aria-hidden /> Personalised picture ·
                          </>
                        ) : (
                          <>
                            <ImageIcon className="size-3" aria-hidden /> Picture ·
                          </>
                        ))}
                      <span className="line-clamp-1">{t.body}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <TemplateStatusBadge status={t.status} />
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {t.category === "UTILITY" ? "Utility" : "Marketing"}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{fmtDate(t.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
