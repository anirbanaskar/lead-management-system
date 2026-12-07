import type { Role } from "@/lib/auth/roles";
import { db, type Queryable } from "@/lib/db/pool";

export interface SessionRow {
  sessionId: string;
  csrfToken: string;
  expiresAt: Date;
  lastSeenAt: Date;
  userId: string;
  name: string;
  email: string;
  role: Role;
  centreIds: string[];
  /** WhatsApp campaigns switched on for the account (Super Admin's switch). */
  waEnabled: boolean;
  /** This user may use WhatsApp campaigns (Super Admin always; others when granted). */
  waAccess: boolean;
  /** The project this session works in (null: the Super Admin hasn't picked one). */
  projectId: string | null;
  projectName: string | null;
}

export async function insertSession(
  q: Queryable,
  input: {
    tokenHash: string;
    userId: string;
    projectId: string | null;
    csrfToken: string;
    ip: string | null;
    userAgent: string | null;
    expiresAt: Date;
  },
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO sessions (token_hash, user_id, project_id, csrf_token, ip, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5::inet, $6, $7) RETURNING id`,
    [
      input.tokenHash,
      input.userId,
      input.projectId,
      input.csrfToken,
      input.ip,
      input.userAgent?.slice(0, 500) ?? null,
      input.expiresAt,
    ],
  );
  return rows[0].id;
}

/**
 * Valid = not revoked, not expired, the user is still active, and (except for the Super Admin)
 * their project is active. Runs across projects: call inside asPlatform().
 */
export async function getValidSession(tokenHash: string, q: Queryable = db): Promise<SessionRow | null> {
  const { rows } = await q.query<SessionRow>(
    `SELECT s.id AS "sessionId", s.csrf_token AS "csrfToken", s.expires_at AS "expiresAt",
            s.last_seen_at AS "lastSeenAt",
            u.id AS "userId", u.name, u.email, u.role,
            COALESCE(ARRAY(SELECT uc.centre_id::text FROM user_centres uc WHERE uc.user_id = u.id), '{}') AS "centreIds",
            COALESCE((SELECT a.enabled FROM wa_account a WHERE a.project_id = s.project_id), false) AS "waEnabled",
            (u.role = 'super_admin' OR u.whatsapp_access) AS "waAccess",
            p.id AS "projectId", p.name AS "projectName"
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN projects p ON p.id = s.project_id
      WHERE s.token_hash = $1
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
        AND u.is_active
        AND (u.project_id IS NULL OR (u.project_id = s.project_id AND p.is_active))`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

/** Sliding expiry: called at most once an hour per session. */
export async function extendSession(sessionId: string, expiresAt: Date, q: Queryable = db): Promise<void> {
  await q.query(`UPDATE sessions SET last_seen_at = now(), expires_at = $2 WHERE id = $1`, [sessionId, expiresAt]);
}

export async function revokeSession(sessionId: string, q: Queryable = db): Promise<void> {
  await q.query(`UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`, [sessionId]);
}

/** The Super Admin switching project (null = the platform page). */
export async function setSessionProject(sessionId: string, projectId: string | null, q: Queryable = db): Promise<void> {
  await q.query(`UPDATE sessions SET project_id = $2 WHERE id = $1`, [sessionId, projectId]);
}

/** Used on deactivation and password change. */
export async function revokeAllSessionsForUser(userId: string, q: Queryable = db): Promise<void> {
  await q.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
}

/** Housekeeping (cron): drop sessions that ended more than 30 days ago. */
export async function purgeOldSessions(q: Queryable = db): Promise<number> {
  const { rowCount } = await q.query(
    `DELETE FROM sessions WHERE COALESCE(revoked_at, expires_at) < now() - interval '30 days'`,
  );
  return rowCount ?? 0;
}
