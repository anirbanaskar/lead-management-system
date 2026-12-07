import Link from "next/link";
import {
  ArrowRight,
  BellOff,
  MessageCircle,
  MessageSquareText,
  PhoneCall,
  PhoneMissed,
  RefreshCw,
  Repeat,
  Sparkles,
  UserRoundCog,
  type LucideIcon,
} from "lucide-react";
import { ColorBadge } from "@/components/leads/badges";
import type { TimelineItem } from "@/lib/db/queries/leads";
import { inboundText } from "@/lib/domain/wa-reports";
import { fmtDateTime, fmtRelative } from "@/lib/format";

/**
 * Generic activity timeline. Each activity_type has its own renderer; unknown types fall back
 * to a plain line.
 */
interface Ctx {
  stages: Record<string, { name: string; color: string }>;
  statuses: Record<string, { name: string; color: string }>;
  users: Record<string, string>;
  /** Whether a WhatsApp campaign by this owner can be opened by the viewer (link vs plain text). */
  canOpenCampaign?: (ownerId: string | null) => boolean;
}

type Renderer = (
  item: TimelineItem,
  ctx: Ctx,
) => { icon: LucideIcon; title: React.ReactNode; body?: React.ReactNode; by?: string };

const WA_STATUS: Record<string, string> = {
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  failed: "Failed",
};

function campaignRef(ctx: Ctx, id: unknown, name: unknown, ownerId: string | null) {
  const label = typeof name === "string" ? name : "a campaign";
  return typeof id === "string" && ctx.canOpenCampaign?.(ownerId) ? (
    <Link href={`/whatsapp/campaigns/${id}`} className="underline-offset-2 hover:underline">
      {label}
    </Link>
  ) : (
    label
  );
}

const FIELD_LABEL: Record<string, string> = {
  fullName: "name",
  phone: "mobile",
  altPhone: "alternate number",
  email: "email",
  city: "city",
  state: "state",
  centreId: "centre",
  classId: "class",
  programId: "program",
  schoolName: "school",
  board: "board",
  medium: "medium",
  marksPercentage: "marks",
  parentName: "parent name",
  parentPhone: "parent mobile",
  sourceId: "source",
  priority: "priority",
};

const stageBadge = (ctx: Ctx, id: unknown) => {
  const s = typeof id === "string" ? ctx.stages[id] : undefined;
  return s ? <ColorBadge color={s.color}>{s.name}</ColorBadge> : <span className="text-muted-foreground">—</span>;
};

const REASON: Record<string, string> = {
  auto_round_robin: "round-robin",
  auto_rule: "assignment rule",
  form_default: "form default",
  manual: "manually",
  bulk: "bulk action",
  deactivation: "previous Caller deactivated",
  import: "import",
};

const RENDERERS: Record<string, Renderer> = {
  call: (i, ctx) => {
    const st = ctx.statuses[String(i.data.status_id)];
    const secs = typeof i.data.duration_seconds === "number" ? i.data.duration_seconds : null;
    const meta = [
      i.data.is_connected === false ? "Not connected" : null,
      secs !== null
        ? `${i.data.duration_is_approximate === false ? "" : "~"}${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, "0")}s`
        : null,
      i.data.source_of_log === "device_calllog" ? "from phone call log" : null,
      i.data.next_follow_up_at ? `next follow-up ${fmtDateTime(String(i.data.next_follow_up_at))}` : null,
    ].filter(Boolean);
    return {
      icon: i.data.is_connected === false ? PhoneMissed : PhoneCall,
      title: (
        <span className="flex flex-wrap items-center gap-2">
          Call {st && <ColorBadge color={st.color}>{st.name}</ColorBadge>}
        </span>
      ),
      body: (
        <>
          {i.data.remarks ? <p className="whitespace-pre-wrap">{String(i.data.remarks)}</p> : null}
          {meta.length > 0 && <p className="text-muted-foreground mt-0.5 text-xs">{meta.join(" · ")}</p>}
        </>
      ),
    };
  },
  stage_change: (i, ctx) => ({
    icon: ArrowRight,
    title: i.data.from_stage_id ? (
      <span className="flex flex-wrap items-center gap-1.5">
        Stage {stageBadge(ctx, i.data.from_stage_id)} <ArrowRight className="size-3" aria-hidden />{" "}
        {stageBadge(ctx, i.data.to_stage_id)}
      </span>
    ) : (
      <span className="flex items-center gap-1.5">Entered pipeline at {stageBadge(ctx, i.data.to_stage_id)}</span>
    ),
  }),
  note: (i) => ({
    icon: MessageSquareText,
    title: "Note",
    body: <p className="whitespace-pre-wrap">{String(i.data.body)}</p>,
  }),
  assignment: (i, ctx) => {
    const to = i.data.to_user_id ? (ctx.users[String(i.data.to_user_id)] ?? "a Caller") : "Unassigned";
    const from = i.data.from_user_id ? ctx.users[String(i.data.from_user_id)] : null;
    return {
      icon: UserRoundCog,
      title: from ? `Reassigned from ${from} to ${to}` : `Assigned to ${to}`,
      body: (
        <span className="text-muted-foreground text-xs">{REASON[String(i.data.reason)] ?? String(i.data.reason)}</span>
      ),
    };
  },
  created: (i) => ({
    icon: Sparkles,
    title: "Lead created",
    body: sourceLine(i.data),
  }),
  updated: (i) => ({
    icon: RefreshCw,
    title: "Details updated",
    body: Array.isArray(i.data.fields) ? (
      <span className="text-muted-foreground text-xs">
        Changed {(i.data.fields as string[]).map((f) => FIELD_LABEL[f] ?? f).join(", ")}
      </span>
    ) : undefined,
  }),
  reopened: () => ({ icon: Repeat, title: "Lead reopened" }),
  whatsapp_out: (i, ctx) => {
    const status = String(i.data.status);
    const read = typeof i.data.read_at === "string" ? `read ${fmtDateTime(i.data.read_at)}` : null;
    return {
      icon: MessageCircle,
      title: (
        <span>
          WhatsApp campaign {campaignRef(ctx, i.data.campaign_id, i.data.campaign_name, i.actorId)}
          <span
            className={status === "failed" ? "text-destructive ml-2 text-xs" : "text-muted-foreground ml-2 text-xs"}
          >
            {WA_STATUS[status] ?? status}
          </span>
        </span>
      ),
      body: (
        <span className="text-muted-foreground text-xs">
          {[
            `Template ${String(i.data.template_name)}`,
            read,
            status === "failed" ? String(i.data.error_text ?? "") : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      ),
    };
  },
  whatsapp_in: (i, ctx) => ({
    icon: MessageCircle,
    title: (
      <span>
        {i.data.type === "button" || i.data.type === "interactive" ? "Tapped a button on WhatsApp" : "WhatsApp reply"}
        {i.data.campaign_id ? (
          <span className="text-muted-foreground font-normal">
            {" "}
            to{" "}
            {campaignRef(
              ctx,
              i.data.campaign_id,
              i.data.campaign_name,
              typeof i.data.owner_id === "string" ? i.data.owner_id : null,
            )}
          </span>
        ) : null}
        {i.data.opt_intent === "out" && <span className="text-destructive ml-2 text-xs">Opted out</span>}
        {i.data.opt_intent === "in" && <span className="text-muted-foreground ml-2 text-xs">Opted back in</span>}
      </span>
    ),
    body: (
      <p className="whitespace-pre-wrap">
        {inboundText(String(i.data.type), typeof i.data.body === "string" ? i.data.body : null)}
      </p>
    ),
    by: "Lead",
  }),
  whatsapp_opted_out: () => ({ icon: BellOff, title: "Stopped WhatsApp campaign messages" }),
  whatsapp_chat: (i) => {
    const status = String(i.data.status);
    return {
      icon: MessageCircle,
      title: (
        <span>
          {i.data.kind === "template" ? "WhatsApp template sent" : "WhatsApp message sent"}
          <span
            className={status === "failed" ? "text-destructive ml-2 text-xs" : "text-muted-foreground ml-2 text-xs"}
          >
            {WA_STATUS[status] ?? (status === "sending" ? "Sending" : status)}
          </span>
        </span>
      ),
      body: (
        <>
          <p className="line-clamp-4 whitespace-pre-wrap">{String(i.data.body ?? "")}</p>
          {status === "failed" && i.data.error_text ? (
            <p className="text-destructive text-xs">{String(i.data.error_text)}</p>
          ) : null}
        </>
      ),
    };
  },
  reenquiry: (i) => ({
    icon: Repeat,
    title: i.data.reopened ? "Enquired again — lead reopened" : "Enquired again",
    body: sourceLine(i.data),
  }),
};

/** "Meta lead form · Admissions 2026 · Campaign X" for created / re-enquiry events. */
function sourceLine(d: Record<string, unknown>) {
  const label = typeof d.label === "string" ? d.label : typeof d.channel === "string" ? String(d.channel) : null;
  const parts = [label, typeof d.campaignName === "string" ? `Campaign ${d.campaignName}` : null].filter(Boolean);
  if (parts.length === 0) return undefined;
  return <span className="text-muted-foreground text-xs">{parts.join(" · ")}</span>;
}

export function Timeline({ items, ctx }: { items: TimelineItem[]; ctx: Ctx }) {
  if (items.length === 0) return <p className="text-muted-foreground text-sm">No activity yet.</p>;
  return (
    <ol className="relative flex flex-col gap-4 border-l pl-5">
      {items.map((item) => {
        const r = (
          RENDERERS[item.activityType] ?? ((i) => ({ icon: Sparkles, title: i.activityType.replace(/_/g, " ") }))
        )(item, ctx);
        const Icon = r.icon;
        return (
          <li key={`${item.activityType}-${item.activityId}`} className="relative">
            <span className="bg-background absolute top-0.5 -left-[29px] flex size-6 items-center justify-center rounded-full border">
              <Icon className="text-muted-foreground size-3.5" aria-hidden />
            </span>
            <div className="text-sm font-medium">{r.title}</div>
            {r.body && <div className="mt-1 text-sm">{r.body}</div>}
            <p className="text-muted-foreground mt-0.5 text-xs" title={fmtDateTime(item.occurredAt)}>
              {r.by ?? item.actorName ?? "System"} · {fmtRelative(item.occurredAt)}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
