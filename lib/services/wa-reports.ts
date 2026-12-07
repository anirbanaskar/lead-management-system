import "server-only";
import { formatInTimeZone } from "date-fns-tz";
import { scopeFor } from "@/lib/auth/roles";
import type { SessionUser } from "@/lib/auth/session";
import { db } from "@/lib/db/pool";
import { writeAudit } from "@/lib/db/queries/audit";
import { getLeadDetail } from "@/lib/db/queries/leads";
import { enforceRateLimit } from "@/lib/db/queries/rate-limits";
import {
  buttonTaps,
  failureReasons,
  listCampaignReport,
  listCampaignReportIds,
  listInbound,
  listOptOuts,
  reportRowsByIds,
} from "@/lib/db/queries/wa-reports";
import { getOptOut, getWaAccount, setOptOut } from "@/lib/db/queries/whatsapp";
import { leadInScope } from "@/lib/db/sql";
import { withTransaction } from "@/lib/db/tx";
import { normalizePhone } from "@/lib/domain/phone";
import { inboundText, skipReasonText, splitPhoneList, type ReplyShow, type ReportShow } from "@/lib/domain/wa-reports";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { chunked, EXPORT_MAX_ROWS, exportResponse, type ExportFormat } from "@/lib/exports/stream";
import { IST } from "@/lib/format";
import { assertWhatsApp } from "@/lib/services/whatsapp";
import { getCampaignView } from "@/lib/services/wa-campaigns";

/**
 * WhatsApp reports (8c). Who sees what follows the campaign rules: a user sees the reports of
 * their own campaigns, centre Admins also those of people in their centres, the Super Admin and
 * all-centre Admins everyone's. The opt-out list is for Admins and the Super Admin.
 */

export const REPORT_PAGE = 50;

export async function getCampaignReport(
  user: SessionUser,
  id: string,
  f: { show: ReportShow; q?: string; page: number },
) {
  const campaign = await getCampaignView(user, id);
  const [list, failures, buttons] = await Promise.all([
    listCampaignReport(campaign.id, { ...f, pageSize: REPORT_PAGE }),
    failureReasons(campaign.id),
    buttonTaps(campaign.id),
  ]);
  return { campaign, ...list, failures, buttons };
}

const ist = (d: Date | null) => (d ? formatInTimeZone(d, IST, "yyyy-MM-dd HH:mm") : "");

const STATUS_WORD: Record<string, string> = {
  queued: "Waiting",
  sending: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  failed: "Failed",
  skipped: "Skipped",
  cancelled: "Cancelled",
};

const REPORT_HEADER = [
  "Mobile",
  "Name",
  "CRM lead",
  "Status",
  "Sent at (IST)",
  "Delivered at (IST)",
  "Read at (IST)",
  "Failed at (IST)",
  "Error code",
  "Why it failed / was skipped",
  "Replies",
  "Last reply",
  "Last reply at (IST)",
  "Opted out",
];

/** Recipient fields worth their own export column (pure; exported for tests). */
export function extraColumns(rows: { phone: string; name: string | null; vars: Record<string, string> | null }[]) {
  const digits = (v: string) => v.replace(/\D/g, "");
  const repeats = (k: string) =>
    rows.every((r) => {
      const v = (r.vars?.[k] ?? "").trim();
      if (!v) return true;
      const d = digits(v);
      return v === (r.name ?? "").trim() || (d.length >= 8 && digits(r.phone).endsWith(d));
    });
  return [...new Set(rows.flatMap((r) => Object.keys(r.vars ?? {})))].filter(
    (k) => !["name", "first_name", "phone"].includes(k) && !repeats(k),
  );
}

export async function exportCampaignReport(
  user: SessionUser,
  id: string,
  f: { show: ReportShow; q?: string },
  format: ExportFormat,
  ip: string | null,
): Promise<Response> {
  const campaign = await getCampaignView(user, id);
  await enforceRateLimit(`export:${user.id}`, 20, 600);
  const ids = await listCampaignReportIds(campaign.id, f, EXPORT_MAX_ROWS + 1);
  if (ids.length > EXPORT_MAX_ROWS)
    throw badRequest(`More than ${EXPORT_MAX_ROWS.toLocaleString("en-IN")} recipients match. Narrow the filter.`);

  // Upload columns (Course, City …) go after the standard ones, in the order first seen — except
  // the file's own number and name columns, which would repeat Mobile and Name.
  const firstRows = await reportRowsByIds(ids.slice(0, 200));
  const extra = extraColumns(firstRows);

  await writeAudit(db, {
    actorId: user.id,
    entityType: "wa_campaign",
    entityId: campaign.id,
    action: "export",
    diff: { format, rows: ids.length, show: f.show, q: f.q ?? null },
    ip,
  });

  const slug =
    campaign.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "campaign";
  return exportResponse({
    format,
    fileBase: `whatsapp-${slug}-${formatInTimeZone(new Date(), IST, "yyyy-MM-dd")}`,
    sheetName: "Recipients",
    header: [...REPORT_HEADER, ...extra],
    widths: [18, 24, 24, 12, 17, 17, 17, 17, 10, 48, 8, 40, 17, 10, ...extra.map(() => 16)],
    chunks: () =>
      chunked(ids, 1000, async (c) =>
        (await reportRowsByIds(c)).map((r) => [
          r.phone,
          r.name ?? "",
          r.leadName ?? "",
          STATUS_WORD[r.status] ?? r.status,
          ist(r.sentAt),
          ist(r.deliveredAt),
          ist(r.readAt),
          ist(r.failedAt),
          r.errorCode ?? "",
          r.status === "skipped" ? skipReasonText(r.skipReason) : r.status === "failed" ? (r.errorText ?? "") : "",
          r.replies,
          r.replies ? inboundText(r.lastReplyType ?? "text", r.lastReply) : "",
          ist(r.lastReplyAt),
          r.optedOut ? "Yes" : "",
          ...extra.map((k) => r.vars?.[k] ?? ""),
        ]),
      ),
  });
}

// ---------------------------------------------------------------------------
// Replies inbox
// ---------------------------------------------------------------------------

export async function listReplies(
  user: SessionUser,
  f: { show: ReplyShow; q?: string; campaign?: string; page: number },
) {
  assertWhatsApp(user);
  return listInbound(user, { ...f, campaignId: f.campaign, pageSize: REPORT_PAGE });
}

// ---------------------------------------------------------------------------
// Opt-out list
// ---------------------------------------------------------------------------

function assertOptOutAdmin(user: SessionUser) {
  assertWhatsApp(user);
  if (user.role === "caller") throw forbidden("Only Admins manage the opt-out list.");
}

export async function listOptOutsView(user: SessionUser, f: { q?: string; page: number }) {
  assertOptOutAdmin(user);
  return listOptOuts({ ...f, pageSize: REPORT_PAGE });
}

/** Adds pasted numbers to the opt-out list. Numbers that don't parse are returned, not guessed. */
export async function addOptOuts(
  user: SessionUser,
  input: { phones: string; note: string | null },
  ip: string | null,
): Promise<{ added: number; already: number; invalid: string[] }> {
  assertOptOutAdmin(user);
  const entries = splitPhoneList(input.phones);
  if (entries.length > 5000) throw badRequest("Add at most 5,000 numbers at a time.");
  const invalid: string[] = [];
  const phones = new Set<string>();
  for (const e of entries) {
    const r = normalizePhone(e);
    if (r.ok) phones.add(r.e164);
    else invalid.push(e);
  }
  if (phones.size === 0) throw badRequest("None of these look like mobile numbers.");

  let added = 0;
  await withTransaction(async (tx) => {
    for (const p of phones) if (await setOptOut(tx, p, true, "manual", user.id, input.note)) added++;
    await writeAudit(tx, {
      actorId: user.id,
      entityType: "wa_optout",
      action: "add",
      diff: { added, numbers: phones.size, note: input.note },
      ip,
    });
  });
  return { added, already: phones.size - added, invalid: invalid.slice(0, 50) };
}

/** Takes a number off the opt-out list (it may be messaged again). Admins only, with a reason. */
export async function removeOptOut(
  user: SessionUser,
  input: { phone: string; reason: string },
  ip: string | null,
): Promise<{ removed: boolean }> {
  assertOptOutAdmin(user);
  const r = normalizePhone(input.phone);
  if (!r.ok) throw badRequest("That isn't a valid mobile number.");
  const before = await getOptOut(r.e164);
  if (!before) throw notFound("That number isn't on the opt-out list.");
  await withTransaction(async (tx) => {
    await setOptOut(tx, r.e164, false, "manual");
    await writeAudit(tx, {
      actorId: user.id,
      entityType: "wa_optout",
      action: "remove",
      diff: { phone: r.e164, was: before.reason, since: before.createdAt, reason: input.reason },
      ip,
    });
  });
  return { removed: true };
}

// ---------------------------------------------------------------------------
// On a lead
// ---------------------------------------------------------------------------

/** WhatsApp status shown on a lead page (null when WhatsApp is off for the account). */
export async function leadWhatsAppState(phone: string) {
  const account = await getWaAccount();
  if (!account.enabled) return null;
  return { optOut: await getOptOut(phone) };
}

/**
 * Anyone who can open the lead may stop WhatsApp campaign messages to it (the safe direction —
 * e.g. the person asked on a call). Allowing them again is done by an Admin on the opt-out list,
 * with a reason.
 */
export async function optOutLead(user: SessionUser, leadId: string, ip: string | null): Promise<{ added: boolean }> {
  const lead = await getLeadDetail(leadId);
  if (!lead || !leadInScope(scopeFor(user), lead)) throw notFound("Lead not found.");
  const account = await getWaAccount();
  if (!account.enabled) throw forbidden("WhatsApp campaigns are switched off for this account.");

  const added = await withTransaction(async (tx) => {
    if (!(await setOptOut(tx, lead.phone, true, "manual", user.id, `From the lead page (${lead.fullName})`)))
      return false;
    await tx.query(`INSERT INTO lead_events (lead_id, type, actor_id) VALUES ($1, 'whatsapp_opted_out', $2)`, [
      lead.id,
      user.id,
    ]);
    await writeAudit(tx, {
      actorId: user.id,
      entityType: "wa_optout",
      entityId: lead.id,
      action: "add",
      diff: { phone: lead.phone, from: "lead page" },
      ip,
    });
    return true;
  });
  return { added };
}
