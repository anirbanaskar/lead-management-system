import { db, type Queryable } from "@/lib/db/pool";

export interface PushSubscriptionRow {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Saves this browser's subscription for the signed-in session. The endpoint is unique per
 * browser install, so a shared phone that changes hands simply moves to the new user/session.
 */
export async function upsertPushSubscription(
  q: Queryable,
  s: { userId: string; sessionId: string; endpoint: string; p256dh: string; auth: string; userAgent: string | null },
): Promise<void> {
  await q.query(
    `INSERT INTO push_subscriptions (user_id, session_id, endpoint, p256dh, auth, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (endpoint) DO UPDATE
       SET user_id = EXCLUDED.user_id, session_id = EXCLUDED.session_id, p256dh = EXCLUDED.p256dh,
           auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent, failure_count = 0`,
    [s.userId, s.sessionId, s.endpoint, s.p256dh, s.auth, s.userAgent],
  );
}

export async function deletePushSubscription(userId: string, endpoint: string, q: Queryable = db): Promise<void> {
  await q.query(`DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2`, [userId, endpoint]);
}

export async function deletePushSubscriptionsForSession(sessionId: string, q: Queryable = db): Promise<void> {
  await q.query(`DELETE FROM push_subscriptions WHERE session_id = $1`, [sessionId]);
}

/**
 * Deliverable subscriptions only: the user is active and the session that created the
 * subscription is still signed in. Signing out, a password reset, "sign out everywhere" or
 * deactivation therefore stops pushes to that device immediately.
 */
export async function listDeliverableSubscriptions(
  userIds: string[],
  q: Queryable = db,
): Promise<PushSubscriptionRow[]> {
  if (userIds.length === 0) return [];
  const { rows } = await q.query<PushSubscriptionRow>(
    `SELECT p.id, p.user_id AS "userId", p.endpoint, p.p256dh, p.auth
       FROM push_subscriptions p
       JOIN sessions s ON s.id = p.session_id AND s.revoked_at IS NULL AND s.expires_at > now()
       JOIN users u ON u.id = p.user_id AND u.is_active
      WHERE p.user_id = ANY($1::uuid[])`,
    [userIds],
  );
  return rows;
}

export async function countDeliverableSubscriptions(userId: string, q: Queryable = db): Promise<number> {
  return (await listDeliverableSubscriptions([userId], q)).length;
}

export async function markPushSuccess(ids: string[], q: Queryable = db): Promise<void> {
  if (ids.length === 0) return;
  await q.query(`UPDATE push_subscriptions SET last_success_at = now(), failure_count = 0 WHERE id = ANY($1::uuid[])`, [
    ids,
  ]);
}

/** Push service says the subscription is gone (404/410), or it kept failing: drop it. */
export async function markPushFailure(id: string, gone: boolean, q: Queryable = db): Promise<void> {
  if (gone) {
    await q.query(`DELETE FROM push_subscriptions WHERE id = $1`, [id]);
    return;
  }
  await q.query(`UPDATE push_subscriptions SET failure_count = failure_count + 1 WHERE id = $1`, [id]);
  await q.query(`DELETE FROM push_subscriptions WHERE id = $1 AND failure_count >= 10`, [id]);
}
