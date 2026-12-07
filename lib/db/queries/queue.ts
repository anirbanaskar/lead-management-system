import type { Scope } from "@/lib/auth/roles";
import { db, type Queryable } from "@/lib/db/pool";
import { leadScopeSql, SqlParams } from "@/lib/db/sql";

/**
 * The calling work queue. Every open lead in scope falls into exactly one section:
 *   unattended — never called / no status since it arrived or re-enquired (oldest first)
 *   overdue    — follow-up time has passed (most overdue first)
 *   today      — follow-up later today, IST
 *   upcoming   — follow-up in the next 7 IST days
 *   later      — follow-up after that, or none set
 */
export const QUEUE_SECTIONS = ["unattended", "overdue", "today", "upcoming", "later"] as const;
export type QueueSection = (typeof QUEUE_SECTIONS)[number];

export interface QueueItem {
  id: string;
  section: QueueSection;
  fullName: string;
  phone: string;
  programName: string | null;
  centreName: string | null;
  stageName: string;
  stageColor: string;
  statusName: string | null;
  statusColor: string | null;
  lastRemarks: string | null;
  priority: "hot" | "warm" | "cold";
  nextFollowUpAt: Date | null;
  needsAttentionSince: Date | null;
  createdAt: Date;
  assigneeName: string | null;
  enquiryCount: number;
  totalCalls: number;
}

export interface QueueResult {
  counts: Record<QueueSection, number>;
  items: QueueItem[];
}

const TOMORROW_IST = `((date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') + interval '1 day') AT TIME ZONE 'Asia/Kolkata')`;
const IN_8_DAYS_IST = `((date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') + interval '8 days') AT TIME ZONE 'Asia/Kolkata')`;

export async function getQueue(
  scope: Scope,
  filters: { callerId?: string; centreId?: string; perSection?: number } = {},
  q: Queryable = db,
): Promise<QueueResult> {
  const p = new SqlParams();
  const where = [`NOT l.is_closed`, leadScopeSql(scope, p)];
  if (filters.callerId === "unassigned") where.push(`l.assigned_to IS NULL`);
  else if (filters.callerId) where.push(`l.assigned_to = ${p.add(filters.callerId)}`);
  if (filters.centreId) where.push(`l.centre_id = ${p.add(filters.centreId)}`);
  const per = p.add(filters.perSection ?? 50);

  const { rows } = await q.query<QueueItem & { sectionTotal: number }>(
    `WITH base AS (
       SELECT l.*,
              CASE
                WHEN l.needs_attention_since IS NOT NULL THEN 'unattended'
                WHEN l.next_follow_up_at < now() THEN 'overdue'
                WHEN l.next_follow_up_at < ${TOMORROW_IST} THEN 'today'
                WHEN l.next_follow_up_at < ${IN_8_DAYS_IST} THEN 'upcoming'
                ELSE 'later'
              END AS section
         FROM leads l
        WHERE ${where.join(" AND ")}
     ), ranked AS (
       SELECT b.*,
              count(*) OVER (PARTITION BY b.section) AS section_total,
              row_number() OVER (
                PARTITION BY b.section
                ORDER BY CASE WHEN b.section = 'unattended' THEN b.needs_attention_since END ASC,
                         b.next_follow_up_at ASC NULLS LAST,
                         CASE b.priority WHEN 'hot' THEN 1 WHEN 'warm' THEN 2 ELSE 3 END,
                         b.created_at DESC
              ) AS rn
         FROM base b
     )
     SELECT r.id, r.section, r.full_name AS "fullName", r.phone, pr.name AS "programName", ce.name AS "centreName",
            st.name AS "stageName", st.color AS "stageColor", cs.name AS "statusName", cs.color AS "statusColor",
            r.last_remarks AS "lastRemarks", r.priority, r.next_follow_up_at AS "nextFollowUpAt",
            r.needs_attention_since AS "needsAttentionSince", r.created_at AS "createdAt", au.name AS "assigneeName",
            r.enquiry_count AS "enquiryCount", r.total_calls AS "totalCalls", r.section_total::int AS "sectionTotal"
       FROM ranked r
       JOIN pipeline_stages st ON st.id = r.current_stage_id
       LEFT JOIN programs pr ON pr.id = r.program_id
       LEFT JOIN centres ce ON ce.id = r.centre_id
       LEFT JOIN call_statuses cs ON cs.id = r.last_status_id
       LEFT JOIN users au ON au.id = r.assigned_to
      WHERE r.rn <= ${per}
      ORDER BY r.section, r.rn`,
    p.values,
  );

  const counts = Object.fromEntries(QUEUE_SECTIONS.map((s) => [s, 0])) as Record<QueueSection, number>;
  for (const r of rows) counts[r.section] = r.sectionTotal;
  const items = rows.map((r) => {
    const item: Omit<typeof r, "sectionTotal"> & { sectionTotal?: number } = { ...r };
    delete item.sectionTotal;
    return item as QueueItem;
  });
  return { counts, items };
}
