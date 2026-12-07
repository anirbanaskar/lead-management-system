import { db, type Queryable } from "@/lib/db/pool";

/**
 * Scheduler queries that turn lead state into notifications (which are then pushed).
 * Every insert carries a dedupe_key, so running these every minute — or from two servers at
 * once — never sends the same alert twice. Each looks back over a bounded window so a fresh
 * deploy doesn't flood people with alerts about last month.
 */

const IST_TIME = `to_char(l.next_follow_up_at AT TIME ZONE 'Asia/Kolkata', 'FMHH12:MI am')`;
const TOMORROW_IST = `((date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') + interval '1 day') AT TIME ZONE 'Asia/Kolkata')`;
const ON_CONFLICT = `ON CONFLICT (project_id, dedupe_key) DO NOTHING`;

/** "Follow-up at 2:15 pm: Arjun Patel" — sent once, `minutes` before the follow-up is due. */
export async function insertFollowUpDueReminders(minutes: number, q: Queryable = db): Promise<number> {
  const { rowCount } = await q.query(
    `INSERT INTO notifications (user_id, type, lead_id, title, body, url, dedupe_key)
     SELECT l.assigned_to, 'follow_up_due', l.id,
            'Follow-up at ' || ${IST_TIME} || ': ' || l.full_name,
            NULLIF(concat_ws(' · ', cs.name, left(l.last_remarks, 120)), ''),
            '/leads/' || l.id,
            'fu:' || l.id || ':' || extract(epoch FROM l.next_follow_up_at)::bigint
       FROM leads l
       JOIN users u ON u.id = l.assigned_to AND u.is_active
       LEFT JOIN call_statuses cs ON cs.id = l.last_status_id
      WHERE NOT l.is_closed
        AND l.next_follow_up_at > now()
        AND l.next_follow_up_at <= now() + make_interval(mins => $1::int)
     ${ON_CONFLICT}`,
    [minutes],
  );
  return rowCount ?? 0;
}

/** "Overdue: call Arjun Patel" — once, 10 minutes after a follow-up was missed (up to 6 h back). */
export async function insertOverdueReminders(q: Queryable = db): Promise<number> {
  const { rowCount } = await q.query(
    `INSERT INTO notifications (user_id, type, lead_id, title, body, url, dedupe_key)
     SELECT l.assigned_to, 'follow_up_overdue', l.id,
            'Overdue: call ' || l.full_name,
            concat_ws(' · ', 'Was due ' || ${IST_TIME}, cs.name),
            '/leads/' || l.id,
            'od:' || l.id || ':' || extract(epoch FROM l.next_follow_up_at)::bigint
       FROM leads l
       JOIN users u ON u.id = l.assigned_to AND u.is_active
       LEFT JOIN call_statuses cs ON cs.id = l.last_status_id
      WHERE NOT l.is_closed
        AND l.needs_attention_since IS NULL
        AND l.next_follow_up_at <= now() - interval '10 minutes'
        AND l.next_follow_up_at > now() - interval '6 hours'
     ${ON_CONFLICT}`,
  );
  return rowCount ?? 0;
}

/**
 * New lead still not called after the SLA: tell the assigned Caller; if nobody is assigned,
 * tell the Admins who cover the lead's centre (an Admin with no centres covers all).
 */
export async function insertUnattendedAlerts(slaMinutes: number, q: Queryable = db): Promise<number> {
  const window = `l.needs_attention_since <= now() - make_interval(mins => $1::int)
                  AND l.needs_attention_since > now() - make_interval(mins => $1::int) - interval '24 hours'
                  AND NOT l.is_closed`;
  const epoch = `extract(epoch FROM l.needs_attention_since)::bigint`;
  const assigned = await q.query(
    `INSERT INTO notifications (user_id, type, lead_id, title, body, url, dedupe_key)
     SELECT l.assigned_to, 'unattended', l.id,
            'Not called yet: ' || l.full_name,
            concat_ws(' · ', 'Waiting over ' || $1::int || ' min', p.name),
            '/leads/' || l.id,
            'ua:' || l.id || ':' || ${epoch}
       FROM leads l
       JOIN users u ON u.id = l.assigned_to AND u.is_active
       LEFT JOIN programs p ON p.id = l.program_id
      WHERE ${window}
     ${ON_CONFLICT}`,
    [slaMinutes],
  );
  const unassigned = await q.query(
    `INSERT INTO notifications (user_id, type, lead_id, title, body, url, dedupe_key)
     SELECT a.id, 'unattended', l.id,
            'Unassigned lead waiting: ' || l.full_name,
            concat_ws(' · ', 'Over ' || $1::int || ' min, nobody assigned', p.name, c.name),
            '/leads/' || l.id,
            'ua:' || l.id || ':' || ${epoch} || ':' || a.id
       FROM leads l
       JOIN users a ON a.role = 'admin' AND a.is_active
       LEFT JOIN programs p ON p.id = l.program_id
       LEFT JOIN centres c ON c.id = l.centre_id
      WHERE l.assigned_to IS NULL
        AND ${window}
        AND (NOT EXISTS (SELECT 1 FROM user_centres uc WHERE uc.user_id = a.id)
             OR EXISTS (SELECT 1 FROM user_centres uc WHERE uc.user_id = a.id AND uc.centre_id = l.centre_id))
     ${ON_CONFLICT}`,
    [slaMinutes],
  );
  return (assigned.rowCount ?? 0) + (unassigned.rowCount ?? 0);
}

/** One morning summary per Caller per IST day, only if they have something to do. */
export async function insertDailyDigests(q: Queryable = db): Promise<number> {
  const { rowCount } = await q.query(
    `WITH c AS (
       SELECT l.assigned_to AS uid,
              count(*) FILTER (WHERE l.needs_attention_since IS NULL AND l.next_follow_up_at < now()) AS overdue,
              count(*) FILTER (WHERE l.needs_attention_since IS NULL AND l.next_follow_up_at >= now()
                                 AND l.next_follow_up_at < ${TOMORROW_IST}) AS today,
              count(*) FILTER (WHERE l.needs_attention_since IS NOT NULL) AS fresh
         FROM leads l
         JOIN users u ON u.id = l.assigned_to AND u.is_active AND u.role = 'caller'
        WHERE NOT l.is_closed
        GROUP BY l.assigned_to)
     INSERT INTO notifications (user_id, type, title, body, url, dedupe_key)
     SELECT uid, 'daily_digest', 'Good morning! Here is your day',
            concat_ws(' · ',
              CASE WHEN overdue > 0 THEN overdue || ' overdue' END,
              CASE WHEN today > 0 THEN today || ' due today' END,
              CASE WHEN fresh > 0 THEN fresh || ' new' END),
            '/my-day',
            'digest:' || uid || ':' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')
       FROM c
      WHERE overdue + today + fresh > 0
     ${ON_CONFLICT}`,
  );
  return rowCount ?? 0;
}

/** Current hour in IST, from the database clock (same clock the queries use). */
export async function currentIstHour(q: Queryable = db): Promise<number> {
  const { rows } = await q.query<{ h: number }>(
    `SELECT extract(hour FROM now() AT TIME ZONE 'Asia/Kolkata')::int AS h`,
  );
  return rows[0].h;
}
