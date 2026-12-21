import type { Scope } from "@/lib/auth/roles";
import { looksLikePhone, phoneSearchDigits } from "@/lib/domain/phone";
import { activeUtm, UTM_NONE, type UtmFilters } from "@/lib/domain/utm";
import { db, type Queryable } from "@/lib/db/pool";
import { leadScopeSql, SqlParams } from "@/lib/db/sql";
import type { LeadFilters, LeadSort, Priority, UpdateLeadInput } from "@/lib/validation/leads";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LeadListRow {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  city: string | null;
  centreId: string | null;
  centreName: string | null;
  className: string | null;
  programName: string | null;
  sourceName: string;
  stageId: string;
  stageName: string;
  stageColor: string;
  stageKind: "open" | "won" | "lost";
  statusName: string | null;
  statusColor: string | null;
  priority: Priority;
  assignedTo: string | null;
  assigneeName: string | null;
  nextFollowUpAt: Date | null;
  lastCalledAt: Date | null;
  totalCalls: number;
  isClosed: boolean;
  lastRemarks: string | null;
  createdAt: Date;
}

export interface LeadDetail extends LeadListRow {
  altPhone: string | null;
  state: string | null;
  classId: string | null;
  programId: string | null;
  sourceId: string;
  schoolName: string | null;
  board: string | null;
  medium: string | null;
  marksPercentage: string | null; // numeric comes back as string
  parentName: string | null;
  parentPhone: string | null;
  lastStatusId: string | null;
  statusCategory: string | null;
  connectedCalls: number;
  firstCalledAt: Date | null;
  lastContactedAt: Date | null;
  enquiryCount: number;
  consecutiveNotConnected: number;
  campaignName: string | null;
  adsetName: string | null;
  adName: string | null;
  formName: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  landingPage: string | null;
  isTest: boolean;
  createdByName: string | null;
  updatedAt: Date;
}

const LIST_COLUMNS = `
  l.id, l.full_name AS "fullName", l.phone, l.email, l.city,
  l.centre_id AS "centreId", ce.name AS "centreName", cl.name AS "className", pr.name AS "programName",
  so.name AS "sourceName",
  l.current_stage_id AS "stageId", st.name AS "stageName", st.color AS "stageColor", st.kind AS "stageKind",
  cs.name AS "statusName", cs.color AS "statusColor",
  l.priority, l.assigned_to AS "assignedTo", au.name AS "assigneeName",
  l.next_follow_up_at AS "nextFollowUpAt", l.last_called_at AS "lastCalledAt", l.total_calls AS "totalCalls",
  l.is_closed AS "isClosed", l.last_remarks AS "lastRemarks", l.created_at AS "createdAt"`;

const LIST_JOINS = `
  JOIN lead_sources so ON so.id = l.source_id
  JOIN pipeline_stages st ON st.id = l.current_stage_id
  LEFT JOIN centres ce ON ce.id = l.centre_id
  LEFT JOIN classes cl ON cl.id = l.class_id
  LEFT JOIN programs pr ON pr.id = l.program_id
  LEFT JOIN call_statuses cs ON cs.id = l.last_status_id
  LEFT JOIN users au ON au.id = l.assigned_to`;

// IST day boundaries as timestamptz, computed in SQL.
const IST_TODAY_START = `(date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`;
const IST_TOMORROW_START = `((date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') + interval '1 day') AT TIME ZONE 'Asia/Kolkata')`;

const SORT_SQL: Record<LeadSort, string> = {
  created: "l.created_at",
  name: "lower(l.full_name)",
  follow_up: "l.next_follow_up_at",
  last_called: "l.last_called_at",
  priority: "CASE l.priority WHEN 'hot' THEN 1 WHEN 'warm' THEN 2 ELSE 3 END",
  stage: "st.sort_order",
};

/** The campaign label the dashboard groups by: campaign name, else form name, else UTM campaign ("" = none). */
export const CAMPAIGN_SQL = `COALESCE(NULLIF(btrim(l.campaign_name), ''), NULLIF(btrim(l.form_name), ''), NULLIF(btrim(l.utm_campaign), ''), '')`;

/** UTM conditions (exact value, ignoring surrounding spaces; "-" = not set). Column names = param names. */
export function utmSql(f: UtmFilters, p: SqlParams): string[] {
  return activeUtm(f).map(([col, v]) =>
    v === UTM_NONE ? `NULLIF(btrim(l.${col}), '') IS NULL` : `btrim(l.${col}) = ${p.add(v)}`,
  );
}

/** Name / email / phone search condition. Phone: any format, partial digits. Name/email: fuzzy (pg_trgm). */
function searchSql(q: string, p: SqlParams): string {
  if (looksLikePhone(q)) {
    const digits = phoneSearchDigits(q);
    if (digits) {
      const pattern = p.add(`%${digits}%`);
      return `(l.phone LIKE ${pattern} OR l.alt_phone LIKE ${pattern} OR l.parent_phone LIKE ${pattern})`;
    }
  }
  const like = p.add(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
  const raw = p.add(q);
  return `(l.full_name ILIKE ${like} OR l.email ILIKE ${like} OR ${raw} <% l.full_name)`;
}

function filterSql(f: LeadFilters, p: SqlParams): string[] {
  const w: string[] = [];
  const anyOf = (col: string, ids: string[]) => {
    if (ids.length) w.push(`${col} = ANY(${p.add(ids)}::uuid[])`);
  };
  if (f.q) w.push(searchSql(f.q, p));
  anyOf("l.centre_id", f.centre);
  anyOf("l.class_id", f.class);
  anyOf("l.program_id", f.program);
  anyOf("l.last_status_id", f.status);
  anyOf("l.current_stage_id", f.stage);
  anyOf("l.source_id", f.source);
  if (f.owner.length) {
    const ids = f.owner.filter((o) => o !== "unassigned");
    const parts: string[] = [];
    if (ids.length) parts.push(`l.assigned_to = ANY(${p.add(ids)}::uuid[])`);
    if (f.owner.includes("unassigned")) parts.push(`l.assigned_to IS NULL`);
    w.push(`(${parts.join(" OR ")})`);
  }
  if (f.priority.length) w.push(`l.priority = ANY(${p.add(f.priority)}::text[])`);
  if (f.state === "open") w.push(`NOT l.is_closed`);
  if (f.state === "closed") w.push(`l.is_closed`);
  if (f.neverCalled) w.push(`l.total_calls = 0`);
  if (f.from) w.push(`l.created_at >= (${p.add(f.from)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  if (f.to) w.push(`l.created_at < ((${p.add(f.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  if (f.campaign) w.push(`${CAMPAIGN_SQL} = ${p.add(f.campaign === "-" ? "" : f.campaign)}`);
  w.push(...utmSql(f, p));
  if (f.minAge) w.push(`l.created_at < now() - make_interval(hours => ${p.add(f.minAge)}::int)`);
  if (f.ev) {
    const from = f.evFrom ? p.add(f.evFrom) : null;
    const to = f.evTo ? p.add(f.evTo) : null;
    const range = (col: string) =>
      (from ? ` AND ${col} >= (${from}::date::timestamp AT TIME ZONE 'Asia/Kolkata')` : "") +
      (to ? ` AND ${col} < ((${to}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')` : "");
    if (f.ev === "entered") {
      const stages = f.evStage.length ? ` AND h.to_stage_id = ANY(${p.add(f.evStage)}::uuid[])` : "";
      w.push(`EXISTS (SELECT 1 FROM stage_history h WHERE h.lead_id = l.id${stages}${range("h.changed_at")})`);
    } else {
      const by = f.evBy.length ? ` AND c.counsellor_id = ANY(${p.add(f.evBy)}::uuid[])` : "";
      const st = f.evStatus.length ? ` AND c.status_id = ANY(${p.add(f.evStatus)}::uuid[])` : "";
      const conn = f.ev === "connected" ? " AND c.is_connected" : "";
      w.push(`EXISTS (SELECT 1 FROM calls c WHERE c.lead_id = l.id${conn}${by}${st}${range("c.called_at")})`);
    }
  }
  switch (f.followUp) {
    case "overdue":
      w.push(`NOT l.is_closed AND l.next_follow_up_at < now()`);
      break;
    case "today":
      w.push(`l.next_follow_up_at >= ${IST_TODAY_START} AND l.next_follow_up_at < ${IST_TOMORROW_START}`);
      break;
    case "upcoming":
      w.push(`l.next_follow_up_at >= ${IST_TOMORROW_START}`);
      break;
    case "none":
      w.push(`l.next_follow_up_at IS NULL AND NOT l.is_closed`);
      break;
  }
  return w;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listLeads(
  scope: Scope,
  f: LeadFilters,
  q: Queryable = db,
): Promise<{ rows: LeadListRow[]; total: number }> {
  const p = new SqlParams();
  const where = [leadScopeSql(scope, p), ...filterSql(f, p)];
  const dir = f.dir === "asc" ? "ASC" : "DESC";
  const nulls = dir === "ASC" ? "NULLS LAST" : "NULLS LAST";
  const limit = p.add(f.pageSize);
  const offset = p.add((f.page - 1) * f.pageSize);
  const { rows } = await q.query<LeadListRow & { total: string }>(
    `SELECT ${LIST_COLUMNS}, count(*) OVER () AS total
       FROM leads l ${LIST_JOINS}
      WHERE ${where.join(" AND ")}
      ORDER BY ${SORT_SQL[f.sort]} ${dir} ${nulls}, l.created_at DESC, l.id
      LIMIT ${limit} OFFSET ${offset}`,
    p.values,
  );
  return { rows, total: rows.length ? Number(rows[0].total) : 0 };
}

/** Ids of every lead matching the filters (for "select all matching" bulk actions), capped. */
export async function listLeadIds(scope: Scope, f: LeadFilters, cap = 500, q: Queryable = db): Promise<string[]> {
  const p = new SqlParams();
  const where = [leadScopeSql(scope, p), ...filterSql(f, p)];
  const { rows } = await q.query<{ id: string }>(
    `SELECT l.id FROM leads l ${LIST_JOINS} WHERE ${where.join(" AND ")} ORDER BY l.created_at DESC LIMIT ${p.add(cap)}`,
    p.values,
  );
  return rows.map((r) => r.id);
}

export interface LeadRecipient {
  id: string;
  fullName: string;
  phone: string;
  centre: string | null;
  className: string | null;
  program: string | null;
  city: string | null;
  stage: string;
  source: string;
}

/** Leads matching the filters with the fields WhatsApp messages can use (campaign recipients). */
export async function leadRecipients(
  scope: Scope,
  f: LeadFilters,
  cap: number,
  q: Queryable = db,
): Promise<LeadRecipient[]> {
  const p = new SqlParams();
  const where = [leadScopeSql(scope, p), ...filterSql(f, p)];
  const { rows } = await q.query<LeadRecipient>(
    `SELECT l.id, l.full_name AS "fullName", l.phone, ce.name AS centre, cl.name AS "className", pr.name AS program,
            l.city, st.name AS stage, so.name AS source
       FROM leads l ${LIST_JOINS}
      WHERE ${where.join(" AND ")}
      ORDER BY l.created_at, l.id
      LIMIT ${p.add(cap)}`,
    p.values,
  );
  return rows;
}

/** Number of leads matching the filters within a scope (WhatsApp lead-filter segments). */
export async function countLeads(scope: Scope, f: LeadFilters, q: Queryable = db): Promise<number> {
  const p = new SqlParams();
  const where = [leadScopeSql(scope, p), ...filterSql(f, p)];
  const { rows } = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM leads l ${LIST_JOINS} WHERE ${where.join(" AND ")}`,
    p.values,
  );
  return rows[0].n;
}

/** Opted-out leads among those matching (their phone is on the WhatsApp opt-out list). */
export async function countOptedOutLeads(scope: Scope, f: LeadFilters, q: Queryable = db): Promise<number> {
  const p = new SqlParams();
  const where = [
    leadScopeSql(scope, p),
    ...filterSql(f, p),
    `EXISTS (SELECT 1 FROM wa_optouts x WHERE x.phone = l.phone)`,
  ];
  const { rows } = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM leads l ${LIST_JOINS} WHERE ${where.join(" AND ")}`,
    p.values,
  );
  return rows[0].n;
}

/**
 * Ids for an export, in the list's current sort order. With `only` (hand-picked rows), the
 * filters are ignored but the scope still applies, so a Caller id list can't leak other leads.
 */
export async function listLeadIdsForExport(
  scope: Scope,
  f: LeadFilters,
  only: string[] | null,
  cap: number,
  q: Queryable = db,
): Promise<string[]> {
  const p = new SqlParams();
  const where = [leadScopeSql(scope, p), ...(only ? [`l.id = ANY(${p.add(only)}::uuid[])`] : filterSql(f, p))];
  const dir = f.dir === "asc" ? "ASC" : "DESC";
  const { rows } = await q.query<{ id: string }>(
    `SELECT l.id FROM leads l ${LIST_JOINS}
      WHERE ${where.join(" AND ")}
      ORDER BY ${SORT_SQL[f.sort]} ${dir} NULLS LAST, l.created_at DESC, l.id
      LIMIT ${p.add(cap)}`,
    p.values,
  );
  return rows.map((r) => r.id);
}

export async function getLeadDetail(id: string, q: Queryable = db): Promise<LeadDetail | null> {
  const { rows } = await q.query<LeadDetail>(
    `SELECT ${LIST_COLUMNS},
            l.alt_phone AS "altPhone", l.state, l.class_id AS "classId", l.program_id AS "programId",
            l.source_id AS "sourceId", l.school_name AS "schoolName", l.board, l.medium,
            l.marks_percentage AS "marksPercentage", l.parent_name AS "parentName", l.parent_phone AS "parentPhone",
            l.last_status_id AS "lastStatusId", cs.category AS "statusCategory",
            l.connected_calls AS "connectedCalls", l.first_called_at AS "firstCalledAt",
            l.last_contacted_at AS "lastContactedAt", l.enquiry_count AS "enquiryCount", l.consecutive_not_connected AS "consecutiveNotConnected",
            l.campaign_name AS "campaignName", l.adset_name AS "adsetName", l.ad_name AS "adName",
            l.form_name AS "formName", l.utm_source AS "utmSource", l.utm_medium AS "utmMedium",
            l.utm_campaign AS "utmCampaign", l.utm_term AS "utmTerm", l.utm_content AS "utmContent",
            l.landing_page AS "landingPage", l.is_test AS "isTest",
            cu.name AS "createdByName", l.updated_at AS "updatedAt"
       FROM leads l ${LIST_JOINS}
       LEFT JOIN users cu ON cu.id = l.created_by
      WHERE l.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

/** Minimal row, locked for update inside a transaction. */
export interface LeadCore {
  id: string;
  fullName: string;
  phone: string;
  centreId: string | null;
  programId: string | null;
  sourceId: string;
  assignedTo: string | null;
  currentStageId: string;
  isClosed: boolean;
}

export async function lockLead(tx: Queryable, id: string): Promise<LeadCore | null> {
  const { rows } = await tx.query<LeadCore>(
    `SELECT id, full_name AS "fullName", phone, centre_id AS "centreId", program_id AS "programId",
            source_id AS "sourceId", assigned_to AS "assignedTo", current_stage_id AS "currentStageId",
            is_closed AS "isClosed"
       FROM leads WHERE id = $1 FOR UPDATE`,
    [id],
  );
  return rows[0] ?? null;
}

export async function lockLeads(tx: Queryable, ids: string[]): Promise<LeadCore[]> {
  const { rows } = await tx.query<LeadCore>(
    `SELECT id, full_name AS "fullName", phone, centre_id AS "centreId", program_id AS "programId",
            source_id AS "sourceId", assigned_to AS "assignedTo", current_stage_id AS "currentStageId",
            is_closed AS "isClosed"
       FROM leads WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
    [ids],
  );
  return rows;
}

export interface DuplicateMatch {
  id: string;
  fullName: string;
  phone: string;
  assignedTo: string | null;
  assigneeName: string | null;
  centreId: string | null;
  centreName: string | null;
  stageName: string;
  createdAt: Date;
}

export async function findLeadByPhone(e164: string, q: Queryable = db): Promise<DuplicateMatch | null> {
  const { rows } = await q.query<DuplicateMatch>(
    `SELECT l.id, l.full_name AS "fullName", l.phone, l.assigned_to AS "assignedTo", au.name AS "assigneeName",
            l.centre_id AS "centreId", ce.name AS "centreName", st.name AS "stageName", l.created_at AS "createdAt"
       FROM leads l
       JOIN pipeline_stages st ON st.id = l.current_stage_id
       LEFT JOIN users au ON au.id = l.assigned_to
       LEFT JOIN centres ce ON ce.id = l.centre_id
      WHERE l.phone = $1`,
    [e164],
  );
  return rows[0] ?? null;
}

export interface SearchHit {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  centreName: string | null;
  programName: string | null;
  stageName: string;
  stageColor: string;
  assigneeName: string | null;
}

/** Header search: name, mobile (any format / partial digits) or email, ranked, scoped. */
export async function searchLeads(scope: Scope, q: string, limit = 8, db_: Queryable = db): Promise<SearchHit[]> {
  const p = new SqlParams();
  const cond = searchSql(q, p);
  const scopeCond = leadScopeSql(scope, p);
  const raw = p.add(q);
  const { rows } = await db_.query<SearchHit>(
    `SELECT l.id, l.full_name AS "fullName", l.phone, l.email, ce.name AS "centreName", pr.name AS "programName",
            st.name AS "stageName", st.color AS "stageColor", au.name AS "assigneeName"
       FROM leads l
       JOIN pipeline_stages st ON st.id = l.current_stage_id
       LEFT JOIN centres ce ON ce.id = l.centre_id
       LEFT JOIN programs pr ON pr.id = l.program_id
       LEFT JOIN users au ON au.id = l.assigned_to
      WHERE ${scopeCond} AND ${cond}
      ORDER BY (lower(l.full_name) = lower(${raw})) DESC,
               word_similarity(${raw}, l.full_name) DESC,
               l.is_closed, l.created_at DESC
      LIMIT ${p.add(limit)}`,
    p.values,
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Writes (always inside a transaction; the service layer adds history/outbox/audit)
// ---------------------------------------------------------------------------

export interface InsertLeadInput {
  fullName: string;
  phone: string;
  altPhone: string | null;
  email: string | null;
  city: string | null;
  state: string | null;
  centreId: string | null;
  classId: string | null;
  programId: string | null;
  schoolName: string | null;
  board: string | null;
  medium: string | null;
  marksPercentage: number | null;
  parentName: string | null;
  parentPhone: string | null;
  sourceId: string;
  priority: Priority;
  currentStageId: string;
  assignedTo: string | null;
  createdBy: string | null;
}

export async function insertLead(tx: Queryable, i: InsertLeadInput): Promise<{ id: string; createdAt: Date }> {
  const { rows } = await tx.query<{ id: string; createdAt: Date }>(
    `INSERT INTO leads (full_name, phone, alt_phone, email, city, state, centre_id, class_id, program_id,
                        school_name, board, medium, marks_percentage, parent_name, parent_phone, source_id,
                        priority, current_stage_id, assigned_to, assigned_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
             CASE WHEN $19::uuid IS NULL THEN NULL ELSE now() END, $20)
     RETURNING id, created_at AS "createdAt"`,
    [
      i.fullName,
      i.phone,
      i.altPhone,
      i.email,
      i.city,
      i.state,
      i.centreId,
      i.classId,
      i.programId,
      i.schoolName,
      i.board,
      i.medium,
      i.marksPercentage,
      i.parentName,
      i.parentPhone,
      i.sourceId,
      i.priority,
      i.currentStageId,
      i.assignedTo,
      i.createdBy,
    ],
  );
  return rows[0];
}

/** Column map for editable details. Keys are UpdateLeadInput keys; values are fixed column names. */
const DETAIL_COLUMNS: Record<keyof UpdateLeadInput, string> = {
  fullName: "full_name",
  phone: "phone",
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
  sourceId: "source_id",
  priority: "priority",
};

/** Current values of the editable columns, for audit diffs. */
export async function getLeadEditable(tx: Queryable, id: string): Promise<Record<string, unknown> | null> {
  const cols = Object.entries(DETAIL_COLUMNS).map(([k, c]) => `${c} AS "${k}"`);
  const { rows } = await tx.query(`SELECT ${cols.join(", ")} FROM leads WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function updateLeadDetails(tx: Queryable, id: string, changes: UpdateLeadInput): Promise<void> {
  const p = new SqlParams();
  const idParam = p.add(id);
  const sets: string[] = [];
  for (const [key, column] of Object.entries(DETAIL_COLUMNS) as [keyof UpdateLeadInput, string][]) {
    if (changes[key] !== undefined) sets.push(`${column} = ${p.add(changes[key])}`);
  }
  if (sets.length === 0) return;
  await tx.query(`UPDATE leads SET ${sets.join(", ")} WHERE id = ${idParam}`, p.values);
}

export async function setLeadAssignee(tx: Queryable, ids: string[], userId: string | null): Promise<void> {
  await tx.query(
    `UPDATE leads SET assigned_to = $2, assigned_at = CASE WHEN $2::uuid IS NULL THEN NULL ELSE now() END
      WHERE id = ANY($1::uuid[])`,
    [ids, userId],
  );
}

/** Moving to a won/lost stage closes the lead; moving to an open stage reopens it. */
export async function setLeadStage(tx: Queryable, id: string, stageId: string, stageKind: string): Promise<void> {
  await tx.query(
    `UPDATE leads
        SET current_stage_id = $2, stage_changed_at = now(),
            is_closed = ($3 <> 'open'),
            closed_at = CASE WHEN $3 <> 'open' THEN COALESCE(closed_at, now()) ELSE NULL END
      WHERE id = $1`,
    [id, stageId, stageKind],
  );
}

export async function insertStageHistory(
  tx: Queryable,
  h: {
    leadId: string;
    fromStageId: string | null;
    toStageId: string;
    changedBy: string | null;
    reason: string;
    callId?: string | null;
  },
): Promise<{ id: string; changedAt: Date }> {
  const { rows } = await tx.query<{ id: string; changedAt: Date }>(
    `INSERT INTO stage_history (lead_id, from_stage_id, to_stage_id, changed_by, reason, call_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, changed_at AS "changedAt"`,
    [h.leadId, h.fromStageId, h.toStageId, h.changedBy, h.reason, h.callId ?? null],
  );
  return rows[0];
}

export async function insertAssignmentHistory(
  tx: Queryable,
  a: { leadId: string; fromUserId: string | null; toUserId: string | null; assignedBy: string | null; reason: string },
): Promise<void> {
  await tx.query(
    `INSERT INTO assignment_history (lead_id, from_user_id, to_user_id, assigned_by, reason) VALUES ($1, $2, $3, $4, $5)`,
    [a.leadId, a.fromUserId, a.toUserId, a.assignedBy, a.reason],
  );
}

export async function insertLeadEvent(
  tx: Queryable,
  e: {
    leadId: string;
    type: string;
    actorId: string | null;
    payload?: Record<string, unknown>;
    intakeId?: string | null;
  },
): Promise<void> {
  await tx.query(`INSERT INTO lead_events (lead_id, type, actor_id, payload, intake_id) VALUES ($1, $2, $3, $4, $5)`, [
    e.leadId,
    e.type,
    e.actorId,
    JSON.stringify(e.payload ?? {}),
    e.intakeId ?? null,
  ]);
}

export async function insertNote(tx: Queryable, leadId: string, authorId: string, body: string): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO notes (lead_id, author_id, body) VALUES ($1, $2, $3) RETURNING id`,
    [leadId, authorId, body],
  );
  return rows[0].id;
}

export async function insertIntake(
  tx: Queryable,
  i: {
    channel: string;
    leadId: string | null;
    outcome: string;
    payload: Record<string, unknown>;
    externalId?: string | null;
  },
): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO lead_intakes (channel, external_id, lead_id, outcome, payload, processed_at)
     VALUES ($1, $2, $3, $4, $5, now()) RETURNING id`,
    [i.channel, i.externalId ?? null, i.leadId, i.outcome, JSON.stringify(i.payload)],
  );
  return rows[0].id;
}

// ---------------------------------------------------------------------------
// Timeline (basic in Milestone 2; Milestone 3 adds call rendering and the log-call flow)
// ---------------------------------------------------------------------------

export interface TimelineItem {
  activityType: string;
  activityId: string;
  occurredAt: Date;
  actorId: string | null;
  actorName: string | null;
  data: Record<string, unknown>;
}

export async function getLeadTimeline(leadId: string, limit = 200, q: Queryable = db): Promise<TimelineItem[]> {
  const { rows } = await q.query<TimelineItem>(
    `SELECT t.activity_type AS "activityType", t.activity_id AS "activityId", t.occurred_at AS "occurredAt",
            t.actor_id AS "actorId", u.name AS "actorName", t.data
       FROM lead_timeline t
       LEFT JOIN users u ON u.id = t.actor_id
      WHERE t.lead_id = $1
      ORDER BY t.occurred_at DESC
      LIMIT $2`,
    [leadId, limit],
  );
  return rows;
}
