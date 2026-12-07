import { db, type Queryable } from "@/lib/db/pool";
import { tooManyRequests } from "@/lib/errors";

/**
 * Fixed-window counter stored in Postgres, so the limit holds across every Node process.
 * One atomic upsert per hit: the window resets once it is older than `windowSeconds`.
 */
export async function hitRateLimit(
  key: string,
  windowSeconds: number,
  q: Queryable = db,
): Promise<{ hits: number; resetAt: Date }> {
  const { rows } = await q.query<{ hits: number; resetAt: Date }>(
    `INSERT INTO rate_limits AS r (key, window_start, hits)
     VALUES ($1, now(), 1)
     ON CONFLICT (key) DO UPDATE SET
       hits = CASE WHEN r.window_start <= now() - make_interval(secs => $2) THEN 1 ELSE r.hits + 1 END,
       window_start = CASE WHEN r.window_start <= now() - make_interval(secs => $2) THEN now() ELSE r.window_start END
     RETURNING hits, window_start + make_interval(secs => $2) AS "resetAt"`,
    [key, windowSeconds],
  );
  return rows[0];
}

export async function clearRateLimit(key: string, q: Queryable = db): Promise<void> {
  await q.query(`DELETE FROM rate_limits WHERE key = $1`, [key]);
}

export async function purgeExpiredRateLimits(q: Queryable = db): Promise<number> {
  const { rowCount } = await q.query(`DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'`);
  return rowCount ?? 0;
}

/** Throws a 429 HttpError once `key` has been hit more than `limit` times in the window. */
export async function enforceRateLimit(key: string, limit: number, windowSeconds = 60): Promise<void> {
  const { hits, resetAt } = await hitRateLimit(key, windowSeconds);
  if (hits > limit) {
    throw tooManyRequests(
      "Too many requests. Please slow down.",
      Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)),
    );
  }
}
