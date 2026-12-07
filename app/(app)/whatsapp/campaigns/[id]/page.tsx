import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { CampaignComposer } from "@/components/whatsapp/campaign-composer";
import { CampaignReport } from "@/components/whatsapp/campaign-report";
import { CampaignStatusView } from "@/components/whatsapp/campaign-status";
import { requireUser } from "@/lib/auth/guards";
import { HttpError } from "@/lib/errors";
import { canUseWhatsApp, listSegmentViews } from "@/lib/services/whatsapp";
import { getCampaignView } from "@/lib/services/wa-campaigns";
import { getCampaignReport, REPORT_PAGE } from "@/lib/services/wa-reports";
import { listTemplateViews } from "@/lib/services/wa-templates";
import { campaignReportQuerySchema } from "@/lib/validation/whatsapp";

export const metadata: Metadata = { title: "WhatsApp campaign" };

export default async function CampaignPage({ params, searchParams }: PageProps<"/whatsapp/campaigns/[id]">) {
  const user = await requireUser();
  if (!canUseWhatsApp(user)) redirect("/whatsapp");
  const c = await getCampaignView(user, (await params).id).catch((err) => {
    if (err instanceof HttpError && err.status === 404) notFound();
    throw err;
  });
  const isOwner = c.ownerId === user.id || user.role === "super_admin";

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/whatsapp/campaigns"
        className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden /> Campaigns
      </Link>
      <div>
        <h2 className="text-xl font-semibold">{c.name}</h2>
        <p className="text-muted-foreground text-sm">
          {c.segmentName} · template {c.templateName} · by {c.ownerName}
        </p>
      </div>
      {c.status === "draft" && isOwner ? (
        <DraftComposer user={user} c={c} />
      ) : (
        <>
          <CampaignStatusView c={c} canControl={isOwner || user.role !== "caller"} canResume={isOwner} />
          {c.counts.total > 0 && <Report user={user} id={c.id} searchParams={await searchParams} />}
        </>
      )}
    </div>
  );
}

async function DraftComposer({
  user,
  c,
}: {
  user: Awaited<ReturnType<typeof requireUser>>;
  c: Awaited<ReturnType<typeof getCampaignView>>;
}) {
  const [segments, templates] = await Promise.all([listSegmentViews(user), listTemplateViews(user)]);
  return (
    <CampaignComposer
      initial={{ id: c.id, name: c.name, segmentId: c.segmentId, templateId: c.templateId, mapping: c.mapping }}
      segments={segments.map((s) => ({ id: s.id, name: s.name, memberCount: s.memberCount }))}
      templates={templates.filter((t) => t.status === "approved")}
    />
  );
}

async function Report({
  user,
  id,
  searchParams,
}: {
  user: Awaited<ReturnType<typeof requireUser>>;
  id: string;
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const filters = campaignReportQuerySchema.parse(searchParams);
  const r = await getCampaignReport(user, id, filters);
  return (
    <CampaignReport
      campaignId={id}
      counts={r.campaign.counts}
      rows={r.rows}
      total={r.total}
      failures={r.failures}
      buttons={r.buttons}
      filters={filters}
      pageSize={REPORT_PAGE}
    />
  );
}
