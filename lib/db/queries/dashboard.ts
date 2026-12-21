import "server-only";
import type { Scope } from "@/lib/auth/roles";
import type { DateRange, Grouping } from "@/lib/domain/date-range";
import { UTM_PARAMS, type UtmParam } from "@/lib/domain/utm";
import { db, type Queryable } from "@/lib/db/pool";
import { CAMPAIGN_SQL, utmSql } from "@/lib/db/queries/leads";
import { leadScopeSql, SqlParams } from "@/lib/db/sql";
import type { DashboardFilters } from "@/lib/validation/dashboard";

/**
 * Dashboard aggregations. All of the counting happens in SQL; periods are IST calendar days
 * (`date::timestamp AT TIME ZONE 'Asia/Kolkata'`) and buckets use `date_trunc` on IST local time,
 * so weeks start on Monday.
 *
 * Definitions (also shown on the dashboard under "About these numbers"):
 * - New leads: leads created in the period.
 * - Calls / connected / contacted: calls made in the period (contacted = unique leads with a connected call).
 * - Counselling, campus visits, applications, admissions: unique leads that ENTERED that stage in the period.
 *   An admission is entering "Fee Paid" or any won stage (Admitted).
 * - Conversion %: admissions ÷ new leads, both in the period.
 * - Funnel: leads created in the period, by the furthest stage each has reached so far.
 * Test leads are excluded everywhere.
 *
 * Filters: centre / class / program / source / stage / UTM always describe the lead. Caller and status describe
 * the lead's owner and last status for lead counts, and the call's Caller and status for call counts.
 */

type Mode = "lead" | "call";

/** Shared WHERE builder. Call-mode queries join `calls c` to `leads l`. */
function conds(scope: Scope, f: DashboardFilters, p: SqlParams, mode: Mode): string {
  const w = ["NOT l.is_test"];
  if (mode === "call" && scope.kind === "own") w.push(`c.counsellor_id = ${p.add(scope.userId)}`);
  else w.push(leadScopeSql(scope, p));
  const anyOf = (col: string, ids: string[]) => {
    if (ids.length) w.push(`${col} = ANY(${p.add(ids)}::uuid[])`);
  };
  anyOf("l.centre_id", f.centre);
  anyOf("l.class_id", f.class);
  anyOf("l.program_id", f.program);
  anyOf("l.source_id", f.source);
  anyOf("l.current_stage_id", f.stage);
  w.push(...utmSql(f.utm, p));
  if (mode === "lead") {
    anyOf("l.last_status_id", f.status);
    anyOf("l.assigned_to", f.caller);
  } else {
    anyOf("c.status_id", f.status);
    anyOf("c.counsellor_id", f.caller);
  }
  return w.join(" AND ");
}

/** `col` within the IST calendar-day range. */
function within(col: string, r: DateRange, p: SqlParams): string {
  return `${col} >= (${p.add(r.from)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND ${col} < ((${p.add(r.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
}

/** Admission = entering Fee Paid or a won stage (alias `s` = pipeline_stages). */
const ADMISSION_STAGE = `(s.kind = 'won' OR s.code = 'fee_paid')`;

const bucketOf = (col: string, g: string) =>
  `to_char(date_trunc(${g}::text, ${col} AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD')`;

// ---------------------------------------------------------------------------
// KPI cards
// ---------------------------------------------------------------------------

export interface KpiValues {
  newLeads: number;
  calls: number;
  connected: number;
  leadsCalled: number;
  contacted: number;
  counselling: number;
  campusVisits: number;
  applications: number;
  admissions: number;
  /** Average seconds from lead creation to its first call, for leads created in the period that were called. */
  firstCallSecs: number | null;
  firstCallLeads: number;
}

export async function getKpis(scope: Scope, f: DashboardFilters, r: DateRange, q: Queryable = db): Promise<KpiValues> {
  const p = new SqlParams();
  const lw = conds(scope, f, p, "lead");
  const cw = conds(scope, f, p, "call");
  const created = within("l.created_at", r, p);
  const called = within("c.called_at", r, p);
  const changed = within("h.changed_at", r, p);
  const { rows } = await q.query<Record<string, string | number | null>>(
    `SELECT nl.*, ca.*, se.*
       FROM (SELECT count(*)::int AS "newLeads",
                    avg(EXTRACT(EPOCH FROM (l.first_called_at - l.created_at)))
                      FILTER (WHERE l.first_called_at IS NOT NULL)::float8 AS "firstCallSecs",
                    count(*) FILTER (WHERE l.first_called_at IS NOT NULL)::int AS "firstCallLeads"
               FROM leads l WHERE ${lw} AND ${created}) nl,
            (SELECT count(*)::int AS calls,
                    count(*) FILTER (WHERE c.is_connected)::int AS connected,
                    count(DISTINCT c.lead_id)::int AS "leadsCalled",
                    count(DISTINCT c.lead_id) FILTER (WHERE c.is_connected)::int AS contacted
               FROM calls c JOIN leads l ON l.id = c.lead_id WHERE ${cw} AND ${called}) ca,
            (SELECT count(DISTINCT h.lead_id) FILTER (WHERE s.code = 'counselling_done')::int AS counselling,
                    count(DISTINCT h.lead_id) FILTER (WHERE s.code = 'campus_visit_done')::int AS "campusVisits",
                    count(DISTINCT h.lead_id) FILTER (WHERE s.code = 'application_submitted')::int AS applications,
                    count(DISTINCT h.lead_id) FILTER (WHERE ${ADMISSION_STAGE})::int AS admissions
               FROM stage_history h
               JOIN pipeline_stages s ON s.id = h.to_stage_id
               JOIN leads l ON l.id = h.lead_id
              WHERE ${lw} AND ${changed}) se`,
    p.values,
  );
  const row = rows[0];
  const n = (k: string) => Number(row?.[k] ?? 0);
  return {
    newLeads: n("newLeads"),
    calls: n("calls"),
    connected: n("connected"),
    leadsCalled: n("leadsCalled"),
    contacted: n("contacted"),
    counselling: n("counselling"),
    campusVisits: n("campusVisits"),
    applications: n("applications"),
    admissions: n("admissions"),
    firstCallSecs: row?.firstCallSecs == null ? null : Number(row.firstCallSecs),
    firstCallLeads: n("firstCallLeads"),
  };
}

// ---------------------------------------------------------------------------
// Trend (new leads, calls, admissions per bucket)
// ---------------------------------------------------------------------------

export interface TrendRow {
  bucket: string;
  leads: number;
  calls: number;
  connected: number;
  admissions: number;
}

export async function getTrend(
  scope: Scope,
  f: DashboardFilters,
  r: DateRange,
  g: Grouping,
  q: Queryable = db,
): Promise<Map<string, TrendRow>> {
  const p = new SqlParams();
  const lw = conds(scope, f, p, "lead");
  const cw = conds(scope, f, p, "call");
  const gp = p.add(g);
  const { rows } = await q.query<{ k: string; b: string; n: number; n2: number }>(
    `SELECT 'leads' AS k, ${bucketOf("l.created_at", gp)} AS b, count(*)::int AS n, 0 AS n2
       FROM leads l WHERE ${lw} AND ${within("l.created_at", r, p)} GROUP BY 2
     UNION ALL
     SELECT 'calls', ${bucketOf("c.called_at", gp)}, count(*)::int, count(*) FILTER (WHERE c.is_connected)::int
       FROM calls c JOIN leads l ON l.id = c.lead_id WHERE ${cw} AND ${within("c.called_at", r, p)} GROUP BY 2
     UNION ALL
     SELECT 'adm', ${bucketOf("h.changed_at", gp)}, count(DISTINCT h.lead_id)::int, 0
       FROM stage_history h JOIN pipeline_stages s ON s.id = h.to_stage_id JOIN leads l ON l.id = h.lead_id
      WHERE ${lw} AND ${ADMISSION_STAGE} AND ${within("h.changed_at", r, p)} GROUP BY 2`,
    p.values,
  );
  const out = new Map<string, TrendRow>();
  for (const row of rows) {
    const t = out.get(row.b) ?? { bucket: row.b, leads: 0, calls: 0, connected: 0, admissions: 0 };
    if (row.k === "leads") t.leads = row.n;
    else if (row.k === "calls") {
      t.calls = row.n;
      t.connected = row.n2;
    } else t.admissions = row.n;
    out.set(row.b, t);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Funnel (cohort: leads created in the period, by furthest stage reached)
// ---------------------------------------------------------------------------

export interface FunnelData {
  total: number;
  lost: number;
  /** stage id → leads that reached this stage or a later one (lost stages excluded). */
  reached: Map<string, number>;
}

export async function getFunnel(
  scope: Scope,
  f: DashboardFilters,
  r: DateRange,
  q: Queryable = db,
): Promise<FunnelData> {
  const p = new SqlParams();
  const lw = conds(scope, f, p, "lead");
  const { rows } = await q.query<{ id: string; n: number }>(
    `WITH cohort AS (
       SELECT l.id, cs.kind AS cur_kind,
              (SELECT max(s.sort_order) FROM stage_history h JOIN pipeline_stages s ON s.id = h.to_stage_id
                WHERE h.lead_id = l.id AND s.kind <> 'lost') AS reached
         FROM leads l JOIN pipeline_stages cs ON cs.id = l.current_stage_id
        WHERE ${lw} AND ${within("l.created_at", r, p)})
     SELECT s.id::text AS id, (SELECT count(*) FROM cohort WHERE cohort.reached >= s.sort_order)::int AS n
       FROM pipeline_stages s WHERE s.kind <> 'lost'
     UNION ALL SELECT '_lost', count(*) FILTER (WHERE cur_kind = 'lost')::int FROM cohort
     UNION ALL SELECT '_total', count(*)::int FROM cohort`,
    p.values,
  );
  const reached = new Map<string, number>();
  let total = 0;
  let lost = 0;
  for (const row of rows) {
    if (row.id === "_total") total = row.n;
    else if (row.id === "_lost") lost = row.n;
    else reached.set(row.id, row.n);
  }
  return { total, lost, reached };
}

// ---------------------------------------------------------------------------
// Stage entries per bucket (status breakdown table)
// ---------------------------------------------------------------------------

/** bucket → stage id → unique leads that entered the stage in that bucket. */
export async function getStageEntries(
  scope: Scope,
  f: DashboardFilters,
  r: DateRange,
  g: Grouping,
  q: Queryable = db,
): Promise<Map<string, Map<string, number>>> {
  const p = new SqlParams();
  const lw = conds(scope, f, p, "lead");
  const gp = p.add(g);
  const { rows } = await q.query<{ b: string; stage: string; n: number }>(
    `SELECT ${bucketOf("h.changed_at", gp)} AS b, h.to_stage_id AS stage, count(DISTINCT h.lead_id)::int AS n
       FROM stage_history h JOIN leads l ON l.id = h.lead_id
      WHERE ${lw} AND ${within("h.changed_at", r, p)}
      GROUP BY 1, 2`,
    p.values,
  );
  const out = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const m = out.get(row.b) ?? new Map<string, number>();
    m.set(row.stage, row.n);
    out.set(row.b, m);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Counsellor performance
// ---------------------------------------------------------------------------

export interface CounsellorRow {
  userId: string;
  name: string;
  isActive: boolean;
  assigned: number;
  calls: number;
  connected: number;
  leadsCalled: number;
  followUpsDue: number;
  followUpsOnTime: number;
  overdueNow: number;
  admissions: number;
}

export async function getCounsellorPerformance(
  scope: Scope,
  f: DashboardFilters,
  r: DateRange,
  graceMinutes: number,
  q: Queryable = db,
): Promise<CounsellorRow[]> {
  const p = new SqlParams();
  const lw = conds(scope, f, p, "lead");
  const cw = conds(scope, f, p, "call");
  const from = `(${p.add(r.from)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  const to = `((${p.add(r.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  const grace = p.add(graceMinutes);
  const userScope =
    scope.kind === "all"
      ? "TRUE"
      : scope.kind === "own"
        ? `u.id = ${p.add(scope.userId)}`
        : `EXISTS (SELECT 1 FROM user_centres uc WHERE uc.user_id = u.id AND uc.centre_id = ANY(${p.add(scope.centreIds)}::uuid[]))`;
  const callerFilter = f.caller.length ? `u.id = ANY(${p.add(f.caller)}::uuid[])` : "TRUE";
  const { rows } = await q.query<CounsellorRow>(
    `WITH
     asg AS (SELECT l.assigned_to AS u, count(*)::int AS n FROM leads l
              WHERE ${lw} AND l.created_at >= ${from} AND l.created_at < ${to} AND l.assigned_to IS NOT NULL GROUP BY 1),
     ca AS (SELECT c.counsellor_id AS u, count(*)::int AS calls, count(*) FILTER (WHERE c.is_connected)::int AS conn,
                   count(DISTINCT c.lead_id)::int AS leads
              FROM calls c JOIN leads l ON l.id = c.lead_id
             WHERE ${cw} AND c.called_at >= ${from} AND c.called_at < ${to} GROUP BY 1),
     due AS (SELECT DISTINCT c.lead_id, c.next_follow_up_at AS due_at FROM calls c
              WHERE c.next_follow_up_at >= ${from} AND c.next_follow_up_at < LEAST(${to}, now())),
     fu AS (SELECT l.assigned_to AS u, count(*)::int AS due,
                   count(*) FILTER (WHERE EXISTS (
                     SELECT 1 FROM calls a WHERE a.lead_id = d.lead_id AND a.follow_up_due_at = d.due_at
                        AND a.called_at <= d.due_at + make_interval(mins => ${grace}::int)))::int AS on_time
              FROM due d JOIN leads l ON l.id = d.lead_id
             WHERE ${lw} AND l.assigned_to IS NOT NULL GROUP BY 1),
     od AS (SELECT l.assigned_to AS u, count(*)::int AS n FROM leads l
             WHERE ${lw} AND NOT l.is_closed AND l.next_follow_up_at < now() AND l.assigned_to IS NOT NULL GROUP BY 1),
     ad AS (SELECT l.assigned_to AS u, count(DISTINCT h.lead_id)::int AS n
              FROM stage_history h JOIN pipeline_stages s ON s.id = h.to_stage_id JOIN leads l ON l.id = h.lead_id
             WHERE ${lw} AND ${ADMISSION_STAGE} AND h.changed_at >= ${from} AND h.changed_at < ${to}
               AND l.assigned_to IS NOT NULL GROUP BY 1)
     SELECT u.id AS "userId", u.name, u.is_active AS "isActive",
            COALESCE(asg.n, 0) AS assigned, COALESCE(ca.calls, 0) AS calls, COALESCE(ca.conn, 0) AS connected,
            COALESCE(ca.leads, 0) AS "leadsCalled", COALESCE(fu.due, 0) AS "followUpsDue",
            COALESCE(fu.on_time, 0) AS "followUpsOnTime", COALESCE(od.n, 0) AS "overdueNow",
            COALESCE(ad.n, 0) AS admissions
       FROM users u
       LEFT JOIN asg ON asg.u = u.id LEFT JOIN ca ON ca.u = u.id LEFT JOIN fu ON fu.u = u.id
       LEFT JOIN od ON od.u = u.id LEFT JOIN ad ON ad.u = u.id
      WHERE (asg.u IS NOT NULL OR ca.u IS NOT NULL OR fu.u IS NOT NULL OR od.u IS NOT NULL OR ad.u IS NOT NULL
             OR (u.role = 'caller' AND u.is_active AND ${userScope}))
        AND ${callerFilter}
      ORDER BY lower(u.name)`,
    p.values,
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Performance by dimension (source, program, class, centre, campaign)
// ---------------------------------------------------------------------------

export const DIMENSIONS = ["source", "program", "class", "centre", "campaign"] as const;
export type Dimension = (typeof DIMENSIONS)[number];

const DIM_KEY: Record<Dimension, string> = {
  source: "l.source_id::text",
  program: "l.program_id::text",
  class: "l.class_id::text",
  centre: "l.centre_id::text",
  campaign: `l.source_id::text || '|' || ${CAMPAIGN_SQL}`,
};

export interface DimensionRow {
  /** Reference id (null = not set); for campaign: "<sourceId>|<campaign label>". */
  key: string | null;
  leads: number;
  calls: number;
  connected: number;
  admissions: number;
}

export async function getDimensionPerformance(
  scope: Scope,
  f: DashboardFilters,
  r: DateRange,
  dim: Dimension,
  q: Queryable = db,
): Promise<DimensionRow[]> {
  const p = new SqlParams();
  const lw = conds(scope, f, p, "lead");
  const cw = conds(scope, f, p, "call");
  const key = DIM_KEY[dim];
  const { rows } = await q.query<DimensionRow>(
    `WITH
     nl AS (SELECT ${key} AS k, count(*)::int AS n FROM leads l WHERE ${lw} AND ${within("l.created_at", r, p)} GROUP BY 1),
     ca AS (SELECT ${key} AS k, count(*)::int AS calls, count(*) FILTER (WHERE c.is_connected)::int AS conn
              FROM calls c JOIN leads l ON l.id = c.lead_id WHERE ${cw} AND ${within("c.called_at", r, p)} GROUP BY 1),
     ad AS (SELECT ${key} AS k, count(DISTINCT h.lead_id)::int AS n
              FROM stage_history h JOIN pipeline_stages s ON s.id = h.to_stage_id JOIN leads l ON l.id = h.lead_id
             WHERE ${lw} AND ${ADMISSION_STAGE} AND ${within("h.changed_at", r, p)} GROUP BY 1),
     keys AS (SELECT k FROM nl UNION SELECT k FROM ca UNION SELECT k FROM ad)
     SELECT keys.k AS key, COALESCE(nl.n, 0) AS leads, COALESCE(ca.calls, 0) AS calls,
            COALESCE(ca.conn, 0) AS connected, COALESCE(ad.n, 0) AS admissions
       FROM keys
       LEFT JOIN nl ON nl.k IS NOT DISTINCT FROM keys.k
       LEFT JOIN ca ON ca.k IS NOT DISTINCT FROM keys.k
       LEFT JOIN ad ON ad.k IS NOT DISTINCT FROM keys.k
      ORDER BY 2 DESC, 3 DESC
      LIMIT 300`,
    p.values,
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Call status breakdown (per status, per Caller)
// ---------------------------------------------------------------------------

export interface CallStatusRow {
  userId: string;
  userName: string;
  statusId: string;
  n: number;
}

export interface StatusMeta {
  id: string;
  name: string;
  color: string;
  category: string;
  sortOrder: number;
}

export async function getCallStatusBreakdown(
  scope: Scope,
  f: DashboardFilters,
  r: DateRange,
  q: Queryable = db,
): Promise<{ rows: CallStatusRow[]; statuses: StatusMeta[] }> {
  const p = new SqlParams();
  const cw = conds(scope, f, p, "call");
  const [counts, statuses] = await Promise.all([
    q.query<CallStatusRow>(
      `SELECT c.counsellor_id AS "userId", u.name AS "userName", c.status_id AS "statusId", count(*)::int AS n
         FROM calls c JOIN leads l ON l.id = c.lead_id JOIN users u ON u.id = c.counsellor_id
        WHERE ${cw} AND ${within("c.called_at", r, p)}
        GROUP BY 1, 2, 3`,
      p.values,
    ),
    // Includes inactive statuses: old calls may use them.
    q.query<StatusMeta>(
      `SELECT id, name, color, category, sort_order AS "sortOrder" FROM call_statuses ORDER BY sort_order, name`,
    ),
  ]);
  return { rows: counts.rows, statuses: statuses.rows };
}

// ---------------------------------------------------------------------------
// Follow-up health (snapshot, ignores the date range)
// ---------------------------------------------------------------------------

export interface FollowUpHealthRow {
  userId: string | null;
  name: string | null;
  overdue: number;
  neverCalled: number;
}

export async function getFollowUpHealth(
  scope: Scope,
  f: DashboardFilters,
  neverCalledHours: number,
  q: Queryable = db,
): Promise<FollowUpHealthRow[]> {
  const p = new SqlParams();
  const lw = conds(scope, f, p, "lead");
  const stale = `l.total_calls = 0 AND l.created_at < now() - make_interval(hours => ${p.add(neverCalledHours)}::int)`;
  const { rows } = await q.query<FollowUpHealthRow>(
    `SELECT l.assigned_to AS "userId", u.name,
            count(*) FILTER (WHERE l.next_follow_up_at < now())::int AS overdue,
            count(*) FILTER (WHERE ${stale})::int AS "neverCalled"
       FROM leads l LEFT JOIN users u ON u.id = l.assigned_to
      WHERE ${lw} AND NOT l.is_closed
      GROUP BY 1, 2
     HAVING count(*) FILTER (WHERE l.next_follow_up_at < now()) > 0
         OR count(*) FILTER (WHERE ${stale}) > 0
      ORDER BY 3 DESC, 4 DESC, lower(u.name) NULLS FIRST`,
    p.values,
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Names for reference ids (inactive rows included: old leads may still use them)
// ---------------------------------------------------------------------------

export type RefNames = Record<"centre" | "class" | "program" | "source", Map<string, string>>;

export async function getRefNames(q: Queryable = db): Promise<RefNames> {
  const { rows } = await q.query<{ t: keyof RefNames; id: string; name: string }>(
    `SELECT 'centre' AS t, id, name FROM centres
     UNION ALL SELECT 'class', id, name FROM classes
     UNION ALL SELECT 'program', id, name FROM programs
     UNION ALL SELECT 'source', id, name FROM lead_sources`,
  );
  const out: RefNames = { centre: new Map(), class: new Map(), program: new Map(), source: new Map() };
  for (const r of rows) out[r.t].set(r.id, r.name);
  return out;
}

// ---------------------------------------------------------------------------
// UTM values for the filter dropdowns (most used first, within the viewer's scope)
// ---------------------------------------------------------------------------

export type UtmOptions = Record<UtmParam, { value: string; n: number }[]>;

export async function getUtmOptions(scope: Scope, perField = 200, q: Queryable = db): Promise<UtmOptions> {
  const p = new SqlParams();
  const scopeCond = leadScopeSql(scope, p);
  const limit = p.add(perField);
  const parts = UTM_PARAMS.map(
    (col) => `(SELECT '${col}' AS k, btrim(l.${col}) AS v, count(*)::int AS n
                 FROM leads l
                WHERE NOT l.is_test AND ${scopeCond} AND NULLIF(btrim(l.${col}), '') IS NOT NULL
                GROUP BY 2 ORDER BY 3 DESC, 2 LIMIT ${limit})`,
  );
  const { rows } = await q.query<{ k: UtmParam; v: string; n: number }>(parts.join(" UNION ALL "), p.values);
  const out = Object.fromEntries(UTM_PARAMS.map((k) => [k, [] as { value: string; n: number }[]])) as UtmOptions;
  for (const r of rows) out[r.k].push({ value: r.v, n: r.n });
  return out;
}
