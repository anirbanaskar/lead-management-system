import type { Scope } from "@/lib/auth/roles";
import { db, type Queryable } from "@/lib/db/pool";
import { leadScopeSql, SqlParams } from "@/lib/db/sql";
import type { CallFilters } from "@/lib/validation/calls";

/**
 * Calls report (Admins): every logged call in a date range, scoped to the leads the viewer can
 * see (an Admin with centres sees calls on those centres' leads).
 */

export interface CallReportRow {
  id: string;
  calledAt: Date;
  leadId: string;
  leadName: string;
  phone: string;
  centreName: string | null;
  callerName: string;
  statusName: string;
  statusColor: string | null;
  isConnected: boolean;
  durationSeconds: number | null;
  durationApprox: boolean;
  remarks: string;
  stageBefore: string | null;
  stageAfter: string | null;
  nextFollowUpAt: Date | null;
  sourceOfLog: "manual" | "device_calllog";
}

export interface CallReportSummary {
  calls: number;
  connected: number;
  leads: number;
  callers: number;
}

/** No dates in the URL → the last 7 days (IST), today included. */
export function resolveCallRange(f: CallFilters, todayIst: string): { from: string; to: string } {
  if (f.from || f.to) {
    const from = f.from ?? f.to!;
    const to = f.to ?? f.from!;
    return from <= to ? { from, to } : { from: to, to: from };
  }
  const d = new Date(`${todayIst}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 6);
  return { from: d.toISOString().slice(0, 10), to: todayIst };
}

const FROM = `
  FROM calls c
  JOIN leads l ON l.id = c.lead_id
  JOIN users u ON u.id = c.counsellor_id
  JOIN call_statuses cs ON cs.id = c.status_id
  LEFT JOIN centres ce ON ce.id = l.centre_id
  LEFT JOIN pipeline_stages sb ON sb.id = c.stage_before
  LEFT JOIN pipeline_stages sa ON sa.id = c.stage_after`;

function whereSql(scope: Scope, f: CallFilters, range: { from: string; to: string }, p: SqlParams): string {
  const w = [
    leadScopeSql(scope, p),
    `c.called_at >= (${p.add(range.from)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`,
    `c.called_at < ((${p.add(range.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`,
  ];
  if (f.by.length) w.push(`c.counsellor_id = ANY(${p.add(f.by)}::uuid[])`);
  if (f.centre.length) w.push(`l.centre_id = ANY(${p.add(f.centre)}::uuid[])`);
  if (f.status.length) w.push(`c.status_id = ANY(${p.add(f.status)}::uuid[])`);
  if (f.connected === "yes") w.push(`c.is_connected`);
  if (f.connected === "no") w.push(`NOT c.is_connected`);
  return w.join(" AND ");
}

export async function listCalls(
  scope: Scope,
  f: CallFilters,
  range: { from: string; to: string },
  q: Queryable = db,
): Promise<{ rows: CallReportRow[]; summary: CallReportSummary }> {
  const p = new SqlParams();
  const where = whereSql(scope, f, range, p);
  const summaryParams = [...p.values];
  const limit = p.add(f.pageSize);
  const offset = p.add((f.page - 1) * f.pageSize);
  const [rows, summary] = await Promise.all([
    q.query<CallReportRow>(
      `SELECT c.id, c.called_at AS "calledAt", c.lead_id AS "leadId", l.full_name AS "leadName", l.phone,
              ce.name AS "centreName", u.name AS "callerName", cs.name AS "statusName", cs.color AS "statusColor",
              c.is_connected AS "isConnected", c.duration_seconds AS "durationSeconds",
              c.duration_is_approximate AS "durationApprox", c.remarks,
              sb.name AS "stageBefore", sa.name AS "stageAfter", c.next_follow_up_at AS "nextFollowUpAt",
              c.source_of_log AS "sourceOfLog"
         ${FROM}
        WHERE ${where}
        ORDER BY c.called_at DESC, c.id
        LIMIT ${limit} OFFSET ${offset}`,
      p.values,
    ),
    q.query<CallReportSummary>(
      `SELECT count(*)::int AS calls, count(*) FILTER (WHERE c.is_connected)::int AS connected,
              count(DISTINCT c.lead_id)::int AS leads, count(DISTINCT c.counsellor_id)::int AS callers
         ${FROM}
        WHERE ${where}`,
      summaryParams,
    ),
  ]);
  return { rows: rows.rows, summary: summary.rows[0] };
}

/** Call ids for an export, newest first. Fetches `cap` rows so the caller can tell "too many". */
export async function listCallIds(
  scope: Scope,
  f: CallFilters,
  range: { from: string; to: string },
  cap: number,
  q: Queryable = db,
): Promise<string[]> {
  const p = new SqlParams();
  const where = whereSql(scope, f, range, p);
  const { rows } = await q.query<{ id: string }>(
    `SELECT c.id ${FROM} WHERE ${where} ORDER BY c.called_at DESC, c.id LIMIT ${p.add(cap)}`,
    p.values,
  );
  return rows.map((r) => r.id);
}

/** People who can appear as "Caller" on a call (inactive ones too, so old calls stay filterable). */
export async function listCallMakers(
  centreIds: string[] | null,
  q: Queryable = db,
): Promise<{ id: string; name: string; isActive: boolean }[]> {
  const { rows } = await q.query<{ id: string; name: string; isActive: boolean }>(
    `SELECT u.id, u.name, u.is_active AS "isActive"
       FROM users u
      WHERE u.role IN ('caller', 'admin')
        AND ($1::uuid[] IS NULL OR EXISTS (
              SELECT 1 FROM user_centres x WHERE x.user_id = u.id AND x.centre_id = ANY($1::uuid[])))
      ORDER BY u.is_active DESC, lower(u.name)`,
    [centreIds],
  );
  return rows;
}
