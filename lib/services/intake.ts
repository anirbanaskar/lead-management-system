import "server-only";
import type { PoolClient } from "pg";
import { db, type Queryable } from "@/lib/db/pool";
import { chooseAssignee } from "@/lib/db/queries/assignment";
import { writeAudit } from "@/lib/db/queries/audit";
import { lastOpenStage, reopenLeadRow } from "@/lib/db/queries/calls";
import {
  applyReenquiry,
  finishIntake,
  insertIntakeLead,
  lockLeadByPhone,
  touchIntegrationForm,
  type IntakeChannel,
  type IntakeLeadRow,
  type IntakeOutcome,
} from "@/lib/db/queries/intakes";
import { insertAssignmentHistory, insertLeadEvent, insertNote, insertStageHistory } from "@/lib/db/queries/leads";
import { insertNotification } from "@/lib/db/queries/notifications";
import { enqueueOutbox } from "@/lib/db/queries/outbox";
import { getSetting } from "@/lib/db/queries/settings";
import { getStageByCode } from "@/lib/db/queries/taxonomy";
import { isUniqueViolation } from "@/lib/db/sql";
import { withTransaction } from "@/lib/db/tx";
import {
  applyMapping,
  looksLikeEmail,
  matchOption,
  normKey,
  parseMarks,
  PRIORITY_WORDS,
  type FieldMapping,
  type MatchOption,
  type RefTarget,
  type ValueMapping,
} from "@/lib/domain/lead-fields";
import { formatPhone, normalizePhone } from "@/lib/domain/phone";
import { utmFromUrl } from "@/lib/domain/utm";

/**
 * One pipeline for every inbound lead (website webhook, Meta, Google Ads, CSV/XLSX rows).
 *
 *   phone not seen before → create the lead (round-robin owner, stage New, timeline, outbox, push)
 *   phone already a lead  → "re-enquiry": count it, back into the Unattended queue, fill blanks,
 *                           reopen it if it was closed (except Admitted), tell the owner.
 *                           (Imports can choose "skip" or "update" instead.)
 *
 * Everything for one lead happens in one transaction together with the lead_intakes row update,
 * so a crash halfway leaves nothing behind and the retry starts clean.
 */

export const CHANNEL_LABEL: Record<IntakeChannel, string> = {
  meta: "Meta lead form",
  google_ads: "Google Ads lead form",
  webhook: "Website",
  import: "Import",
  manual: "Manual",
};

export interface RefLists {
  centres: MatchOption[];
  classes: MatchOption[];
  programs: MatchOption[];
  sources: MatchOption[];
}

let refCache: { at: number; value: RefLists } | null = null;

/** Active centres / classes / programs / sources for matching answers (cached for 30 s). */
export async function getRefLists(q: Queryable = db): Promise<RefLists> {
  if (refCache && Date.now() - refCache.at < 30_000) return refCache.value;
  const list = (table: string, withCode = false) =>
    q
      .query<MatchOption>(
        `SELECT id, name${withCode ? ", code" : ""} FROM ${table} WHERE is_active ORDER BY sort_order, name`,
      )
      .then((r) => r.rows);
  const [centres, classes, programs, sources] = await Promise.all([
    list("centres"),
    list("classes"),
    list("programs"),
    list("lead_sources", true),
  ]);
  refCache = { at: Date.now(), value: { centres, classes, programs, sources } };
  return refCache.value;
}

export function clearRefListCache() {
  refCache = null;
}

export interface LeadDefaults {
  centreId?: string | null;
  classId?: string | null;
  programId?: string | null;
  sourceId?: string | null;
}

export type Attribution = Partial<
  Pick<
    IntakeLeadRow,
    | "integrationFormId"
    | "externalLeadId"
    | "campaignId"
    | "campaignName"
    | "adsetId"
    | "adsetName"
    | "adId"
    | "adName"
    | "formName"
    | "utmSource"
    | "utmMedium"
    | "utmCampaign"
    | "utmTerm"
    | "utmContent"
    | "landingPage"
  >
>;

export interface BuiltLead {
  lead: IntakeLeadRow | null;
  /** Why the lead can't be used (bad phone, no name...). */
  invalid: string | null;
  /** Answers that didn't match a settings list: { class: "10th std" } */
  unmatched: Partial<Record<RefTarget, string>>;
  /** Text from an "assigned to" column (imports). */
  assigneeText: string | null;
  remarks: string | null;
}

/**
 * Mapped record → lead row. Unmatched class/program/centre/source answers fall back to the
 * defaults and are kept in custom_fields so nothing the student typed is lost.
 */
export function buildLead(
  record: Record<string, unknown>,
  mapping: FieldMapping,
  ctx: {
    refs: RefLists;
    valueMapping?: ValueMapping;
    defaults?: LeadDefaults;
    fallbackSourceId: string;
    attribution?: Attribution;
    isTest?: boolean;
    rawPayload?: unknown;
    requireName?: boolean;
  },
): BuiltLead {
  const { values: v, custom } = applyMapping(record, mapping);
  const unmatched: BuiltLead["unmatched"] = {};
  const ref = (target: RefTarget, list: MatchOption[], fallback: string | null | undefined): string | null => {
    const text = v[target];
    if (!text) return fallback ?? null;
    const id = matchOption(text, list, ctx.valueMapping?.[target]);
    if (id) return id;
    // An explicit "leave blank" in the value mapping is a decision, not an unmatched value.
    const vm = ctx.valueMapping?.[target];
    if (!(vm && normKey(text) in vm)) {
      unmatched[target] = text;
      custom[`${target} (as entered)`] = text;
    }
    return fallback ?? null;
  };

  const result: BuiltLead = {
    lead: null,
    invalid: null,
    unmatched,
    assigneeText: v.assignee ?? null,
    remarks: v.remarks ?? null,
  };

  const phone = normalizePhone(v.phone ?? "");
  if (!v.phone) {
    result.invalid = "Phone number is missing";
    return result;
  }
  if (!phone.ok) {
    result.invalid = `Phone "${v.phone}": ${phone.reason}`;
    return result;
  }
  let fullName = v.fullName?.slice(0, 120) ?? "";
  if (fullName.length < 2) {
    if (ctx.requireName) {
      result.invalid = "Name is missing";
      return result;
    }
    fullName = `Lead ${formatPhone(phone.e164).slice(-5)}`;
  }

  const optPhone = (text: string | undefined, label: string) => {
    if (!text) return null;
    const r = normalizePhone(text);
    if (r.ok) return r.e164;
    custom[`${label} (as entered)`] = text;
    return null;
  };
  let email: string | null = null;
  if (v.email) {
    if (looksLikeEmail(v.email)) email = v.email.toLowerCase();
    else custom["email (as entered)"] = v.email;
  }

  const d = ctx.defaults ?? {};
  const a = ctx.attribution ?? {};
  const cut = (s: string | undefined, n: number) => (s ? s.slice(0, n) : null);
  const landingPage = a.landingPage ?? cut(v.landingPage, 1000);
  // UTMs sent as their own fields win; otherwise take them from the landing page URL's query string.
  const urlUtm = utmFromUrl(landingPage);
  result.lead = {
    fullName,
    phone: phone.e164,
    altPhone: optPhone(v.altPhone, "alt phone"),
    email,
    city: cut(v.city, 80),
    state: cut(v.state, 80),
    centreId: ref("centre", ctx.refs.centres, d.centreId),
    classId: ref("class", ctx.refs.classes, d.classId),
    programId: ref("program", ctx.refs.programs, d.programId),
    schoolName: cut(v.schoolName, 160),
    board: cut(v.board, 60),
    medium: cut(v.medium, 40),
    marksPercentage: parseMarks(v.marksPercentage),
    parentName: cut(v.parentName, 120),
    parentPhone: optPhone(v.parentPhone, "parent phone"),
    sourceId: ref("source", ctx.refs.sources, d.sourceId) ?? ctx.fallbackSourceId,
    priority: PRIORITY_WORDS[(v.priority ?? "").toLowerCase()] ?? "warm",
    integrationFormId: a.integrationFormId ?? null,
    externalLeadId: a.externalLeadId ?? cut(v.externalId, 200),
    campaignId: a.campaignId ?? null,
    campaignName: a.campaignName ?? cut(v.campaignName, 300),
    adsetId: a.adsetId ?? null,
    adsetName: a.adsetName ?? cut(v.adsetName, 300),
    adId: a.adId ?? null,
    adName: a.adName ?? cut(v.adName, 300),
    formName: a.formName ?? null,
    utmSource: a.utmSource ?? cut(v.utmSource, 200) ?? urlUtm.utm_source ?? null,
    utmMedium: a.utmMedium ?? cut(v.utmMedium, 200) ?? urlUtm.utm_medium ?? null,
    utmCampaign: a.utmCampaign ?? cut(v.utmCampaign, 200) ?? urlUtm.utm_campaign ?? null,
    utmTerm: a.utmTerm ?? cut(v.utmTerm, 200) ?? urlUtm.utm_term ?? null,
    utmContent: a.utmContent ?? cut(v.utmContent, 200) ?? urlUtm.utm_content ?? null,
    landingPage,
    isTest: ctx.isTest ?? false,
    customFields: custom,
    rawPayload: ctx.rawPayload ?? null,
  };
  return result;
}

// ---------------------------------------------------------------------------
// Create or re-enquire
// ---------------------------------------------------------------------------

export interface IngestOptions {
  intakeId: string;
  channel: IntakeChannel;
  /** The person importing; null for webhooks / integrations. */
  actorId: string | null;
  /** undefined = automatic (rules → round-robin); null = Unassigned; id = that Caller. */
  assigneeId?: string | null;
  /** assignment_history reason when `assigneeId` is set. */
  assignReason?: "form_default" | "import" | "manual";
  /** What to do when the phone is already a lead. Webhooks/integrations always use "reenquiry". */
  duplicate?: "reenquiry" | "skip" | "update";
  /** Push/bell notification per lead. Imports send one summary per Caller at the end instead. */
  notify?: boolean;
  remarks?: string | null;
  /** Shown on the timeline / notification, e.g. "Meta lead form · Admissions 2026". */
  label?: string;
  ip?: string | null;
}

export interface IngestResult {
  outcome: Extract<IntakeOutcome, "created" | "reenquiry" | "updated" | "skipped">;
  leadId: string;
  assignedTo: string | null;
  reopened?: boolean;
}

const UPDATABLE: (keyof IntakeLeadRow)[] = [
  "fullName",
  "altPhone",
  "email",
  "city",
  "state",
  "centreId",
  "classId",
  "programId",
  "schoolName",
  "board",
  "medium",
  "marksPercentage",
  "parentName",
  "parentPhone",
];
const COLUMN: Partial<Record<keyof IntakeLeadRow, string>> = {
  fullName: "full_name",
  altPhone: "alt_phone",
  email: "email",
  city: "city",
  state: "state",
  centreId: "centre_id",
  classId: "class_id",
  programId: "program_id",
  schoolName: "school_name",
  board: "board",
  medium: "medium",
  marksPercentage: "marks_percentage",
  parentName: "parent_name",
  parentPhone: "parent_phone",
};

/** Runs inside the caller's transaction. Also marks the intake row done. */
export async function ingestTx(tx: PoolClient, lead: IntakeLeadRow, o: IngestOptions): Promise<IngestResult> {
  const label = o.label ?? CHANNEL_LABEL[o.channel];
  const existing = await lockLeadByPhone(tx, lead.phone);

  if (existing) {
    const mode = o.duplicate ?? "reenquiry";
    if (mode === "skip") {
      await finishIntake(tx, o.intakeId, { outcome: "skipped", leadId: existing.id, error: "Phone already exists" });
      return { outcome: "skipped", leadId: existing.id, assignedTo: existing.assignedTo };
    }
    if (mode === "update") return updateExisting(tx, existing.id, existing.assignedTo, lead, o);
    return reenquire(tx, existing, lead, o, label);
  }

  // --- New lead ---
  const stage = await getStageByCode("new", tx);
  if (!stage) throw new Error("Pipeline stage 'new' is missing");
  let assignedTo: string | null = null;
  let reason: string = o.assignReason ?? "manual";
  if (o.assigneeId !== undefined) {
    assignedTo = o.assigneeId;
  } else {
    const choice = await chooseAssignee(tx, {
      centreId: lead.centreId,
      programId: lead.programId,
      sourceId: lead.sourceId,
    });
    assignedTo = choice?.userId ?? null;
    reason = choice?.reason ?? "manual";
  }

  const leadId = await insertIntakeLead(tx, lead, { stageId: stage.id, assignedTo, createdBy: o.actorId });
  const history = await insertStageHistory(tx, {
    leadId,
    fromStageId: null,
    toStageId: stage.id,
    changedBy: o.actorId,
    reason: "created",
  });
  await insertLeadEvent(tx, {
    leadId,
    type: "created",
    actorId: o.actorId,
    intakeId: o.intakeId,
    payload: { channel: o.channel, label, formName: lead.formName, campaignName: lead.campaignName },
  });
  if (assignedTo) {
    await insertAssignmentHistory(tx, {
      leadId,
      fromUserId: null,
      toUserId: assignedTo,
      assignedBy: o.actorId,
      reason,
    });
    if (o.notify !== false && assignedTo !== o.actorId) {
      await insertNotification(tx, {
        userId: assignedTo,
        type: "lead_assigned",
        leadId,
        title: `New lead: ${lead.fullName}`,
        body: label,
        dedupeKey: `new:${o.intakeId}`,
      });
    }
  }
  if (o.remarks && o.actorId) await insertNote(tx, leadId, o.actorId, o.remarks.slice(0, 4000));
  if (lead.integrationFormId) await touchIntegrationForm(tx, lead.integrationFormId);
  await writeAudit(tx, {
    actorId: o.actorId,
    entityType: "lead",
    entityId: leadId,
    action: "create",
    diff: { channel: o.channel },
    ip: o.ip,
  });
  await enqueueOutbox(tx, "lead", leadId);
  await enqueueOutbox(tx, "stage_history", history.id, { leadId, toStageId: stage.id, reason: "created" });
  await finishIntake(tx, o.intakeId, { outcome: "created", leadId });
  return { outcome: "created", leadId, assignedTo };
}

async function reenquire(
  tx: PoolClient,
  existing: Awaited<ReturnType<typeof lockLeadByPhone>> & object,
  lead: IntakeLeadRow,
  o: IngestOptions,
  label: string,
): Promise<IngestResult> {
  const filled = await applyReenquiry(tx, existing.id, lead);

  // Reopen closed leads — except Admitted (won) and the status codes listed in settings.
  const noReopen = await getSetting("reenquiry_no_reopen_status_codes", tx);
  let reopened = false;
  let historyId: string | null = null;
  let restoreId: string | null = null;
  if (existing.isClosed && existing.stageKind !== "won" && !noReopen.includes(existing.statusCode ?? "")) {
    restoreId = (await lastOpenStage(tx, existing.id)) ?? (await getStageByCode("contacted", tx))?.id ?? null;
    if (restoreId) {
      await reopenLeadRow(tx, existing.id, restoreId);
      reopened = true;
      if (restoreId !== existing.stageId) {
        historyId = (
          await insertStageHistory(tx, {
            leadId: existing.id,
            fromStageId: existing.stageId,
            toStageId: restoreId,
            changedBy: null,
            reason: "reenquiry",
          })
        ).id;
      }
    }
  }

  // The owner left: hand the lead to someone who can call it.
  let assignedTo = existing.assignedTo;
  if (assignedTo && existing.ownerActive === false && (reopened || !existing.isClosed)) {
    const choice = await chooseAssignee(tx, {
      centreId: existing.centreId,
      programId: existing.programId,
      sourceId: existing.sourceId,
    });
    await tx.query(`UPDATE leads SET assigned_to = $2, assigned_at = now() WHERE id = $1`, [
      existing.id,
      choice?.userId ?? null,
    ]);
    await insertAssignmentHistory(tx, {
      leadId: existing.id,
      fromUserId: assignedTo,
      toUserId: choice?.userId ?? null,
      assignedBy: null,
      reason: "deactivation",
    });
    assignedTo = choice?.userId ?? null;
  }

  await insertLeadEvent(tx, {
    leadId: existing.id,
    type: "reenquiry",
    actorId: o.actorId,
    intakeId: o.intakeId,
    payload: {
      channel: o.channel,
      label,
      formName: lead.formName,
      campaignName: lead.campaignName,
      sourceId: lead.sourceId,
      reopened,
      filled,
      enteredName: lead.fullName !== existing.fullName ? lead.fullName : undefined,
    },
  });
  if (assignedTo && o.notify !== false) {
    await insertNotification(tx, {
      userId: assignedTo,
      type: "reenquiry",
      leadId: existing.id,
      title: `${reopened ? "Reopened — enquired again" : "Enquired again"}: ${existing.fullName}`,
      body: label,
      dedupeKey: `reenq:${o.intakeId}`,
    });
  }
  if (lead.integrationFormId) await touchIntegrationForm(tx, lead.integrationFormId);
  await enqueueOutbox(tx, "lead", existing.id);
  if (historyId && restoreId) {
    await enqueueOutbox(tx, "stage_history", historyId, {
      leadId: existing.id,
      fromStageId: existing.stageId,
      toStageId: restoreId,
      reason: "reenquiry",
    });
  }
  await finishIntake(tx, o.intakeId, { outcome: "reenquiry", leadId: existing.id });
  return { outcome: "reenquiry", leadId: existing.id, assignedTo, reopened };
}

/** Import "update duplicates": overwrite details with the file's non-empty values. */
async function updateExisting(
  tx: PoolClient,
  leadId: string,
  assignedTo: string | null,
  lead: IntakeLeadRow,
  o: IngestOptions,
): Promise<IngestResult> {
  const cols = UPDATABLE.filter((k) => lead[k] !== null && lead[k] !== undefined && lead[k] !== "");
  const before = await tx.query<Record<string, unknown>>(
    `SELECT ${cols.map((k) => `${COLUMN[k]} AS "${k}"`).join(", ") || "id"} FROM leads WHERE id = $1`,
    [leadId],
  );
  const changed = cols.filter((k) => String(before.rows[0]?.[k] ?? "") !== String(lead[k]));
  if (changed.length > 0) {
    const params: unknown[] = [leadId];
    const sets = changed.map((k) => {
      params.push(lead[k]);
      return `${COLUMN[k]} = $${params.length}`;
    });
    await tx.query(`UPDATE leads SET ${sets.join(", ")} WHERE id = $1`, params);
    await insertLeadEvent(tx, {
      leadId,
      type: "updated",
      actorId: o.actorId,
      intakeId: o.intakeId,
      payload: { fields: changed, via: o.channel },
    });
    await writeAudit(tx, {
      actorId: o.actorId,
      entityType: "lead",
      entityId: leadId,
      action: "update",
      diff: Object.fromEntries(changed.map((k) => [k, [before.rows[0]?.[k] ?? null, lead[k]]])),
      ip: o.ip,
    });
    await enqueueOutbox(tx, "lead", leadId);
  }
  await finishIntake(tx, o.intakeId, {
    outcome: "updated",
    leadId,
    error: changed.length === 0 ? "No changes" : null,
  });
  return { outcome: "updated", leadId, assignedTo };
}

/** Own transaction; a race on the phone unique index (two deliveries at once) retries as a re-enquiry. */
export async function ingest(lead: IntakeLeadRow, o: IngestOptions): Promise<IngestResult> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await withTransaction((tx) => ingestTx(tx, lead, o));
    } catch (err) {
      if (attempt === 0 && isUniqueViolation(err, "leads_phone_uq")) continue;
      if (isUniqueViolation(err, "leads_source_external_uq")) {
        // Same platform lead id already stored on a lead: treat as already processed.
        return withTransaction((tx) => ingestTx(tx, { ...lead, externalLeadId: null }, o));
      }
      throw err;
    }
  }
}
