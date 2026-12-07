import "server-only";
import type { SessionUser } from "@/lib/auth/session";
import { db, type Queryable } from "@/lib/db/pool";
import { writeAudit } from "@/lib/db/queries/audit";
import { leadRecipients } from "@/lib/db/queries/leads";
import {
  cancelQueuedMessages,
  getCampaign,
  getTemplate,
  insertCampaign,
  insertMessages,
  listCampaigns,
  sentTodayByOwner,
  uniqueRecipients24h,
  updateCampaign,
  type NewMessage,
  type WaCampaignRow,
  type WaTemplateRow,
} from "@/lib/db/queries/wa-campaigns";
import { allSegmentMembers, getSegment, getWaAccount, optedOutAmong } from "@/lib/db/queries/whatsapp";
import { withTransaction } from "@/lib/db/tx";
import { formatPhone } from "@/lib/domain/phone";
import { tierLimit } from "@/lib/domain/wa-send";
import { mappingComplete, previewText, templateVarSlots, type CampaignMapping } from "@/lib/domain/wa-templates";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import {
  assertWhatsApp,
  getSegmentView,
  leadFiltersFrom,
  segmentOwnerScope,
  waCredentials,
} from "@/lib/services/whatsapp";
import type { CampaignInput } from "@/lib/validation/whatsapp";

/** Largest campaign (recipients). Bigger lists: split the segment. */
export const MAX_RECIPIENTS = 50_000;

// ---------------------------------------------------------------------------
// Recipients and their fields
// ---------------------------------------------------------------------------

const LEAD_FIELDS = ["name", "first_name", "phone", "centre", "class", "program", "city", "stage", "source"];

export interface Recipient {
  phone: string;
  name: string | null;
  leadId: string | null;
  fields: Record<string, string>;
}

const firstName = (n: string | null | undefined) => (n ?? "").trim().split(/\s+/)[0] ?? "";

/** Fields a campaign on this segment can use in variables and image text. */
export async function segmentFields(segmentId: string, user: SessionUser): Promise<string[]> {
  const s = await getSegment(user, segmentId);
  if (!s) return [];
  return s.kind === "upload" ? ["name", "first_name", "phone", ...s.columns] : LEAD_FIELDS;
}

/** Everyone a segment covers right now (lead filters are worked out as the segment's owner sees leads). */
export async function resolveRecipients(
  segment: { id: string; kind: "upload" | "lead_filter"; ownerId: string; leadFilters: Record<string, string> | null },
  cap = MAX_RECIPIENTS + 1,
  q: Queryable = db,
): Promise<Recipient[]> {
  if (segment.kind === "upload") {
    const members = await allSegmentMembers(segment.id, q);
    return members.slice(0, cap).map((m) => ({
      phone: m.phone,
      name: m.name,
      leadId: m.leadId,
      fields: { ...m.data, name: m.name ?? "", first_name: firstName(m.name), phone: formatPhone(m.phone) },
    }));
  }
  const scope = await segmentOwnerScope(segment.ownerId);
  const leads = await leadRecipients(scope, leadFiltersFrom(segment.leadFilters ?? {}), cap, q);
  return leads.map((l) => ({
    phone: l.phone,
    name: l.fullName,
    leadId: l.id,
    fields: {
      name: l.fullName,
      first_name: firstName(l.fullName),
      phone: formatPhone(l.phone),
      centre: l.centre ?? "",
      class: l.className ?? "",
      program: l.program ?? "",
      city: l.city ?? "",
      stage: l.stage,
      source: l.source,
    },
  }));
}

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

export async function listCampaignViews(u: SessionUser) {
  assertWhatsApp(u);
  return listCampaigns(u);
}

export async function getCampaignView(u: SessionUser, id: string): Promise<WaCampaignRow> {
  assertWhatsApp(u);
  const c = await getCampaign(u, id);
  if (!c) throw notFound("Campaign not found.");
  return c;
}

function assertOwnerOrSuper(u: SessionUser, c: WaCampaignRow) {
  if (c.ownerId !== u.id && u.role !== "super_admin")
    throw forbidden("Only the person who made this campaign can change it.");
}

async function checkInputs(u: SessionUser, input: CampaignInput) {
  const segment = await getSegment(u, input.segmentId);
  if (!segment || segment.archivedAt) throw badRequest("Choose a segment you can use.");
  const template = await getTemplate(input.templateId);
  if (!template || template.archivedAt || template.status !== "approved")
    throw badRequest("Choose a template Meta has approved.");
  return { segment, template };
}

export async function saveCampaign(u: SessionUser, id: string | null, input: CampaignInput, ip: string | null) {
  assertWhatsApp(u);
  await checkInputs(u, input);
  if (id) {
    const c = await getCampaignView(u, id);
    assertOwnerOrSuper(u, c);
    if (c.status !== "draft") throw conflict("Only drafts can be changed.");
    await updateCampaign(
      db,
      id,
      { name: input.name, segmentId: input.segmentId, templateId: input.templateId, mapping: input.mapping },
      ["draft"],
    );
    return { id };
  }
  const newId = await insertCampaign(db, {
    name: input.name,
    ownerId: u.id,
    segmentId: input.segmentId,
    templateId: input.templateId,
    mapping: input.mapping,
  });
  await writeAudit(db, {
    actorId: u.id,
    entityType: "wa_campaign",
    entityId: newId,
    action: "create",
    diff: { name: [null, input.name] },
    ip,
  });
  return { id: newId };
}

// ---------------------------------------------------------------------------
// Preview and estimate
// ---------------------------------------------------------------------------

export function imageProblem(t: WaTemplateRow): string | null {
  if (t.headerType !== "image") return null;
  if (t.headerImageMode === "static" && t.headerImageId) return null;
  if (t.headerImageMode === "dynamic" && t.designId) return null;
  return "This template has a picture header but no picture chosen yet. An Admin can set it on the template page.";
}

export interface CampaignPreview {
  recipients: number;
  optedOut: number;
  willSend: number;
  costPerMessage: number;
  estimatedCost: number;
  /** Sender's daily limit left today (null = no limit). */
  dailyLeft: number | null;
  /** Account's 24-hour messaging limit left (null = unlimited). */
  accountLeft: number | null;
  /** Days needed at the current limits (1 = all today). */
  days: number;
  samples: {
    phone: string;
    name: string | null;
    fields: Record<string, string>;
    header: string | null;
    body: string;
    footer: string | null;
  }[];
  problem: string | null;
  fields: string[];
}

export async function previewCampaign(
  u: SessionUser,
  input: { segmentId: string; templateId: string; mapping: CampaignMapping },
  ownerId = u.id,
): Promise<CampaignPreview> {
  assertWhatsApp(u);
  const segment = await getSegmentView(u, input.segmentId);
  const template = await getTemplate(input.templateId);
  if (!template) throw notFound("Template not found.");
  const recipients = await resolveRecipients(segment);
  const out = await optedOutAmong(recipients.map((r) => r.phone));
  const willSend = recipients.length - out.size;
  const account = await getWaAccount();
  const rate = template.category === "UTILITY" ? account.costUtility : account.costMarketing;

  const owner = await db.query<{ limit: number | null; role: string }>(
    `SELECT whatsapp_daily_limit AS "limit", role FROM users WHERE id = $1`,
    [ownerId],
  );
  const limit = owner.rows[0]?.role === "super_admin" ? null : (owner.rows[0]?.limit ?? null);
  const sentToday = (await sentTodayByOwner([ownerId])).get(ownerId) ?? 0;
  const dailyLeft = limit === null ? null : Math.max(0, limit - sentToday);
  const tier = tierLimit(account.messagingLimit);
  const accountLeft = tier === null ? null : Math.max(0, tier - (await uniqueRecipients24h()));
  // Today's room first (what's left of the sender's and the number's limits), then a full day each.
  const perDay = Math.min(limit ?? Infinity, tier ?? Infinity);
  const today = Math.min(dailyLeft ?? Infinity, accountLeft ?? Infinity);
  const days =
    willSend === 0
      ? 0
      : willSend <= today
        ? 1
        : !Number.isFinite(perDay)
          ? 1
          : 1 + Math.ceil((willSend - today) / Math.max(1, perDay));

  const slots = templateVarSlots(template);
  const problem =
    recipients.length > MAX_RECIPIENTS
      ? `This segment has more than ${MAX_RECIPIENTS.toLocaleString("en-IN")} numbers. Split it.`
      : (imageProblem(template) ?? mappingComplete(slots, input.mapping));

  return {
    recipients: Math.min(recipients.length, MAX_RECIPIENTS),
    optedOut: out.size,
    willSend,
    costPerMessage: rate,
    estimatedCost: Math.round(willSend * rate * 100) / 100,
    dailyLeft,
    accountLeft,
    days,
    samples: recipients
      .filter((r) => !out.has(r.phone))
      .slice(0, 3)
      .map((r) => ({
        phone: r.phone,
        name: r.name,
        fields: r.fields,
        ...previewText(template, input.mapping, r.fields),
      })),
    problem,
    fields: segment.kind === "upload" ? ["name", "first_name", "phone", ...segment.columns] : LEAD_FIELDS,
  };
}

// ---------------------------------------------------------------------------
// Launch, schedule, pause, resume, cancel
// ---------------------------------------------------------------------------

/** Builds the recipient rows (opted-out numbers are recorded as skipped) and starts sending. */
export async function startCampaign(campaignId: string, q: Queryable): Promise<{ queued: number; skipped: number }> {
  const c = await getCampaign(null, campaignId, q);
  if (!c) throw notFound("Campaign not found.");
  const segment = await q.query<{
    id: string;
    kind: "upload" | "lead_filter";
    ownerId: string;
    leadFilters: Record<string, string> | null;
  }>(`SELECT id, kind, owner_id AS "ownerId", lead_filters AS "leadFilters" FROM wa_segments WHERE id = $1`, [
    c.segmentId,
  ]);
  const recipients = await resolveRecipients(segment.rows[0], MAX_RECIPIENTS, q);
  const out = await optedOutAmong(
    recipients.map((r) => r.phone),
    q,
  );
  const rows: NewMessage[] = recipients.map((r) => ({
    phone: r.phone,
    name: r.name,
    leadId: r.leadId,
    vars: r.fields,
    status: out.has(r.phone) ? "skipped" : "queued",
    skipReason: out.has(r.phone) ? "opted_out" : null,
  }));
  await insertMessages(q, campaignId, rows);
  const account = await getWaAccount(q);
  const template = await getTemplate(c.templateId, q);
  const queued = rows.filter((r) => r.status === "queued").length;
  await updateCampaign(q, campaignId, {
    status: queued > 0 ? "sending" : "done",
    started: true,
    ...(queued === 0 ? { finished: true } : {}),
    pausedReason: null,
    costRate: template?.category === "UTILITY" ? account.costUtility : account.costMarketing,
  });
  return { queued, skipped: rows.length - queued };
}

export async function launchCampaign(u: SessionUser, id: string, when: "now" | string, ip: string | null) {
  assertWhatsApp(u);
  const c = await getCampaignView(u, id);
  assertOwnerOrSuper(u, c);
  if (c.status !== "draft") throw conflict("This campaign has already been started.");
  const account = await getWaAccount();
  if (!account.enabled || !(await waCredentials())) throw conflict("WhatsApp isn't connected and switched on.");

  const preview = await previewCampaign(
    u,
    { segmentId: c.segmentId, templateId: c.templateId, mapping: c.mapping },
    c.ownerId,
  );
  if (preview.problem) throw badRequest(preview.problem);
  if (preview.willSend === 0) throw badRequest("Nobody to send to: the segment is empty or everyone has opted out.");

  if (when !== "now") {
    const at = new Date(when);
    if (at.getTime() < Date.now() + 4 * 60_000) throw badRequest("Schedule at least 5 minutes ahead, or send now.");
    if (at.getTime() > Date.now() + 30 * 86_400_000) throw badRequest("Schedule within the next 30 days.");
    const ok = await updateCampaign(db, id, { status: "scheduled", scheduledAt: at }, ["draft"]);
    if (!ok) throw conflict("This campaign has already been started.");
    await writeAudit(db, {
      actorId: u.id,
      entityType: "wa_campaign",
      entityId: id,
      action: "schedule",
      diff: { at: [null, at.toISOString()], recipients: [null, preview.willSend] },
      ip,
    });
    return { status: "scheduled" as const };
  }

  const res = await withTransaction(async (tx) => {
    const locked = await tx.query(`SELECT 1 FROM wa_campaigns WHERE id = $1 AND status = 'draft' FOR UPDATE`, [id]);
    if (!locked.rowCount) throw conflict("This campaign has already been started.");
    return startCampaign(id, tx);
  });
  await writeAudit(db, {
    actorId: u.id,
    entityType: "wa_campaign",
    entityId: id,
    action: "launch",
    diff: { queued: [null, res.queued], skipped: [null, res.skipped] },
    ip,
  });
  const { kickWhatsAppSender } = await import("@/lib/services/wa-sender");
  kickWhatsAppSender();
  return { status: "sending" as const, ...res };
}

export async function campaignAction(
  u: SessionUser,
  id: string,
  action: "pause" | "resume" | "cancel",
  ip: string | null,
) {
  assertWhatsApp(u);
  const c = await getCampaignView(u, id);
  // Owners control their campaigns; Admins / Super Admin can also stop anyone's they can see.
  if (c.ownerId !== u.id && u.role === "caller") throw forbidden();
  if (action === "resume" && c.ownerId !== u.id && u.role !== "super_admin")
    throw forbidden("Only the owner can resume a campaign.");

  if (action === "pause") {
    if (
      !(await updateCampaign(db, id, { status: "paused", pausedReason: `Paused by ${u.name}` }, [
        "sending",
        "scheduled",
      ]))
    )
      throw conflict("Only sending or scheduled campaigns can be paused.");
  } else if (action === "resume") {
    const template = await getTemplate(c.templateId);
    if (template?.status !== "approved") throw conflict("The template is no longer approved; it can't be resumed.");
    // Started campaigns carry on sending; ones paused before their start time keep (or take) a start time.
    const patch = c.startedAt
      ? { status: "sending" as const }
      : {
          status: "scheduled" as const,
          scheduledAt: c.scheduledAt && c.scheduledAt > new Date() ? c.scheduledAt : new Date(),
        };
    if (!(await updateCampaign(db, id, { ...patch, pausedReason: null }, ["paused"])))
      throw conflict("Only paused campaigns can be resumed.");
    const { kickWhatsAppSender } = await import("@/lib/services/wa-sender");
    kickWhatsAppSender();
  } else {
    await withTransaction(async (tx) => {
      if (
        !(await updateCampaign(tx, id, { status: "cancelled", finished: true }, [
          "draft",
          "scheduled",
          "sending",
          "paused",
        ]))
      )
        throw conflict("This campaign has already finished.");
      await cancelQueuedMessages(tx, id);
    });
  }
  await writeAudit(db, { actorId: u.id, entityType: "wa_campaign", entityId: id, action, ip });
  return { ok: true };
}
