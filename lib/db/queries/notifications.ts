import { db, type Queryable } from "@/lib/db/pool";
import { markPushDirty } from "@/lib/push/kick";

export type NotificationType =
  | "lead_assigned"
  | "reenquiry"
  | "follow_up_due"
  | "follow_up_overdue"
  | "unattended"
  | "daily_digest"
  | "system"
  | "whatsapp_message";

/**
 * In-app notification, which is also pushed to the user's devices (push_status = 'pending' is
 * picked up by the dispatcher right after the request, or by the scheduler within a minute).
 * `dedupeKey` makes repeats a no-op.
 */
export async function insertNotification(
  tx: Queryable,
  n: {
    userId: string;
    type: NotificationType;
    leadId?: string | null;
    title: string;
    body?: string | null;
    url?: string | null;
    dedupeKey?: string;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO notifications (user_id, type, lead_id, title, body, url, dedupe_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (project_id, dedupe_key) DO NOTHING`,
    [
      n.userId,
      n.type,
      n.leadId ?? null,
      n.title,
      n.body ?? null,
      n.url ?? (n.leadId ? `/leads/${n.leadId}` : null),
      n.dedupeKey ?? null,
    ],
  );
  markPushDirty();
}

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  url: string | null;
  leadId: string | null;
  readAt: string | null;
  createdAt: string;
}

export async function listNotifications(
  userId: string,
  limit = 30,
  q: Queryable = db,
): Promise<{ unread: number; items: NotificationItem[] }> {
  const [items, unread] = await Promise.all([
    q.query<NotificationItem>(
      `SELECT id, type, title, body, url, lead_id AS "leadId", read_at AS "readAt", created_at AS "createdAt"
         FROM notifications
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT $2`,
      [userId, limit],
    ),
    q.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [
      userId,
    ]),
  ]);
  return { unread: unread.rows[0]?.n ?? 0, items: items.rows };
}

/** Marks the given notifications (or all, when `ids` is omitted) as read. Only the owner's rows. */
export async function markNotificationsRead(userId: string, ids?: string[], q: Queryable = db): Promise<number> {
  const { rowCount } = ids
    ? await q.query(
        `UPDATE notifications SET read_at = now()
          WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2::uuid[])`,
        [userId, ids],
      )
    : await q.query(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [userId]);
  return rowCount ?? 0;
}

export interface PendingPush {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string | null;
  url: string | null;
  leadId: string | null;
  projectId: string;
  /** For the Super Admin, who may have another project open when they tap it. */
  toOwner: boolean;
}

/**
 * Claims up to `limit` notifications waiting to be pushed (marks them 'sent' so a concurrent
 * dispatcher can't take them too). Anything older than 6 hours is stale and skipped instead:
 * a "follow-up in 30 minutes" push is useless the next day.
 */
export async function claimPendingPushes(limit = 200, q: Queryable = db): Promise<PendingPush[]> {
  await q.query(
    `UPDATE notifications SET push_status = 'skipped'
      WHERE push_status = 'pending' AND created_at < now() - interval '6 hours'`,
  );
  const { rows } = await q.query<PendingPush>(
    `UPDATE notifications n SET push_status = 'sent', pushed_at = now()
      WHERE n.id IN (
        SELECT id FROM notifications
         WHERE push_status = 'pending'
         ORDER BY created_at
         LIMIT $1
         FOR UPDATE SKIP LOCKED)
      RETURNING n.id, n.user_id AS "userId", n.type, n.title, n.body, n.url, n.lead_id AS "leadId",
                n.project_id AS "projectId",
                COALESCE((SELECT u.role = 'super_admin' FROM users u WHERE u.id = n.user_id), false) AS "toOwner"`,
    [limit],
  );
  return rows;
}

export async function setPushStatus(ids: string[], status: "sent" | "skipped" | "failed", q: Queryable = db) {
  if (ids.length === 0) return;
  await q.query(`UPDATE notifications SET push_status = $2 WHERE id = ANY($1::uuid[])`, [ids, status]);
}

/** Opaque "load older" cursor: the last row's created_at + id. */
export interface NotificationCursor {
  at: string;
  id: string;
}

/** One page of a user's notification history (newest first), for /notifications. */
export async function listNotificationHistory(
  userId: string,
  opts: { before?: NotificationCursor | null; unreadOnly?: boolean; limit?: number },
  q: Queryable = db,
): Promise<{ items: NotificationItem[]; next: NotificationCursor | null }> {
  const limit = opts.limit ?? 50;
  const params: unknown[] = [userId, limit + 1];
  let where = "user_id = $1";
  if (opts.unreadOnly) where += " AND read_at IS NULL";
  if (opts.before) {
    params.push(opts.before.at, opts.before.id);
    where += ` AND (created_at, id) < ($3::timestamptz, $4::uuid)`;
  }
  const { rows } = await q.query<NotificationItem & { at: string }>(
    `SELECT id, type, title, body, url, lead_id AS "leadId", read_at AS "readAt", created_at AS "createdAt",
            created_at::text AS at
       FROM notifications
      WHERE ${where}
      ORDER BY created_at DESC, id DESC
      LIMIT $2`,
    params,
  );
  const more = rows.length > limit;
  const page = more ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    items: page.map((r) => {
      const n: NotificationItem & { at?: string } = { ...r };
      delete n.at;
      return n;
    }),
    next: more && last ? { at: last.at, id: last.id } : null,
  };
}

/**
 * Housekeeping: read notifications go after 90 days, unread ones after 180.
 * (Notifications are a convenience feed; the lead timeline is the permanent record.)
 */
export async function purgeOldNotifications(q: Queryable = db): Promise<number> {
  const { rowCount } = await q.query(
    `DELETE FROM notifications
      WHERE created_at < now() - interval '90 days'
        AND (read_at IS NOT NULL OR created_at < now() - interval '180 days')`,
  );
  return rowCount ?? 0;
}
