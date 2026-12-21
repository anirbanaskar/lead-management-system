import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MessagesSquare, Pencil } from "lucide-react";
import { LeadCallActions } from "@/components/calls/lead-call-actions";
import { ColorBadge, PriorityBadge } from "@/components/leads/badges";
import { LeadAdminActions, NoteForm } from "@/components/leads/lead-actions";
import { Timeline } from "@/components/leads/timeline";
import { LeadOptOutButton } from "@/components/whatsapp/opt-out-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/guards";
import { isAdminRole, scopeFor } from "@/lib/auth/roles";
import { getLeadDetail, getLeadTimeline } from "@/lib/db/queries/leads";
import { getUserNames } from "@/lib/db/queries/names";
import { getLookups, listTaxonomy } from "@/lib/db/queries/taxonomy";
import { listActiveCallers } from "@/lib/db/queries/user-admin";
import { leadInScope } from "@/lib/db/sql";
import { formatPhone } from "@/lib/domain/phone";
import { chatPath } from "@/lib/domain/wa-chat";
import { fmtDate, fmtDateTime, fmtRelative } from "@/lib/format";
import { canUseWhatsApp } from "@/lib/services/whatsapp";
import { leadWhatsAppState } from "@/lib/services/wa-reports";

export const metadata: Metadata = { title: "Lead" };

export default async function LeadPage({ params }: PageProps<"/leads/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const lead = await getLeadDetail(id);
  if (!lead || !leadInScope(scopeFor(user), lead)) notFound();

  const admin = isAdminRole(user.role);
  const scoped = user.role === "admin" && user.centreIds.length > 0;
  const [timeline, lookups, allStatuses, callers, wa] = await Promise.all([
    getLeadTimeline(id),
    getLookups(),
    listTaxonomy("call-statuses", { includeInactive: true }),
    admin ? listActiveCallers(scoped ? user.centreIds : null) : Promise.resolve([]),
    leadWhatsAppState(lead.phone),
  ]);
  const userIds = timeline.flatMap((t) => [t.data.to_user_id, t.data.from_user_id].filter(Boolean) as string[]);
  const users = await getUserNames(userIds);
  const ctx = {
    stages: Object.fromEntries(lookups.stages.map((s) => [s.id, { name: s.name, color: s.color }])),
    statuses: Object.fromEntries(allStatuses.map((s) => [s.id, { name: String(s.name), color: String(s.color) }])),
    users,
    // Campaign pages follow campaign visibility; anything the viewer can't open shows as plain text.
    canOpenCampaign: (ownerId: string | null) =>
      canUseWhatsApp(user) && (user.role !== "caller" || ownerId === user.id),
  };

  const overdue = lead.nextFollowUpAt && !lead.isClosed && new Date(lead.nextFollowUpAt) < new Date();
  const details: [string, React.ReactNode][] = [
    ["Mobile", formatPhone(lead.phone)],
    ["Alternate", lead.altPhone ? formatPhone(lead.altPhone) : null],
    ["Email", lead.email],
    ["Centre", lead.centreName],
    ["Program", lead.programName],
    ["Class", lead.className],
    ["School", lead.schoolName],
    ["Board / medium", [lead.board, lead.medium].filter(Boolean).join(" · ") || null],
    ["Marks", lead.marksPercentage ? `${Number(lead.marksPercentage)}%` : null],
    [
      "Parent",
      [lead.parentName, lead.parentPhone && formatPhone(lead.parentPhone)].filter(Boolean).join(" · ") || null,
    ],
    ["City", [lead.city, lead.state].filter(Boolean).join(", ") || null],
    ["Source", lead.sourceName],
    ["Campaign", [lead.campaignName, lead.adsetName, lead.adName].filter(Boolean).join(" / ") || null],
    ["Form", lead.formName],
    ["UTM source", lead.utmSource],
    ["UTM medium", lead.utmMedium],
    ["UTM campaign", lead.utmCampaign],
    ["UTM term", lead.utmTerm],
    ["UTM content", lead.utmContent],
    ["Landing page", landingPageLink(lead.landingPage)],
    ["Enquiries", lead.enquiryCount > 1 ? `${lead.enquiryCount} times` : null],
    ["Added", `${fmtDate(lead.createdAt)}${lead.createdByName ? ` by ${lead.createdByName}` : ""}`],
  ];

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{lead.fullName}</h1>
              <PriorityBadge priority={lead.priority} />
              {lead.isTest && <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-800">Test lead</span>}
              {wa?.optOut && (
                <Badge variant="outline" title={`Since ${fmtDateTime(wa.optOut.createdAt)}`}>
                  No WhatsApp campaigns
                </Badge>
              )}
            </div>
            <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-2 text-sm">
              <ColorBadge color={lead.stageColor}>{lead.stageName}</ColorBadge>
              {lead.statusName && <ColorBadge color={lead.statusColor}>{lead.statusName}</ColorBadge>}
              <span>{lead.programName ?? "No program"}</span>
              <span>· {lead.assigneeName ?? "Unassigned"}</span>
            </div>
          </div>
          <Button variant="outline" render={<Link href={`/leads/${lead.id}/edit`} />}>
            <Pencil aria-hidden /> Edit
          </Button>
        </div>
        <LeadCallActions lead={{ id: lead.id, fullName: lead.fullName, phone: lead.phone }} isClosed={lead.isClosed} />
        {wa && (canUseWhatsApp(user) || !wa.optOut) && (
          <div className="flex flex-wrap gap-2">
            {canUseWhatsApp(user) && (
              <Button variant="outline" size="sm" render={<Link href={chatPath(lead.phone)} />}>
                <MessagesSquare aria-hidden /> Chat in CRM
              </Button>
            )}
            {!wa.optOut && <LeadOptOutButton leadId={lead.id} />}
          </div>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="flex flex-col gap-5">
          <Card>
            <CardHeader>
              <CardTitle>Follow-up</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <Stat
                label="Next follow-up"
                value={lead.nextFollowUpAt ? fmtDateTime(lead.nextFollowUpAt) : "—"}
                danger={!!overdue}
              />
              <Stat label="Calls" value={`${lead.totalCalls} (${lead.connectedCalls} connected)`} />
              <Stat label="Last call" value={lead.lastCalledAt ? fmtRelative(lead.lastCalledAt) : "Never"} />
              <Stat label="Last remark" value={lead.lastRemarks ?? "—"} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-x-4 gap-y-3 text-sm sm:grid-cols-2">
                {details
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-muted-foreground text-xs">{k}</dt>
                      <dd className="break-words">{v}</dd>
                    </div>
                  ))}
              </dl>
            </CardContent>
          </Card>

          {admin && (
            <Card>
              <CardHeader>
                <CardTitle>Owner and stage</CardTitle>
              </CardHeader>
              <CardContent>
                <LeadAdminActions
                  leadId={lead.id}
                  assignedTo={lead.assignedTo}
                  stageId={lead.stageId}
                  callers={callers}
                  stages={lookups.stages}
                />
              </CardContent>
            </Card>
          )}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Activity</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <NoteForm leadId={lead.id} />
            <Timeline items={timeline} ctx={ctx} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** Only http(s) URLs become links (the value comes from outside the CRM). */
function landingPageLink(url: string | null): React.ReactNode {
  if (!url) return null;
  if (!/^https?:\/\//i.test(url)) return url;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="text-primary break-all underline">
      {url}
    </a>
  );
}

function Stat({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className={danger ? "text-destructive font-medium" : "line-clamp-2 break-words"}>{value}</div>
    </div>
  );
}
