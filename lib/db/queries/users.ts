import type { Role } from "@/lib/auth/roles";
import { db, type Queryable } from "@/lib/db/pool";

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const USER_COLUMNS = `
  u.id, u.name, u.email, u.phone, u.role,
  u.is_active     AS "isActive",
  u.last_login_at AS "lastLoginAt",
  u.created_by    AS "createdBy",
  u.created_at    AS "createdAt",
  u.updated_at    AS "updatedAt"`;

export async function getUserById(id: string, q: Queryable = db): Promise<User | null> {
  const { rows } = await q.query<User>(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = $1`, [id]);
  return rows[0] ?? null;
}

export interface LoginCandidate extends User {
  passwordHash: string;
  /** Null for the Super Admin (works in every project). */
  projectId: string | null;
  projectName: string | null;
  projectActive: boolean;
}

/**
 * For sign-in only: every account with this email, in any project, with its password hash.
 * The same email may exist in several projects. Call inside asPlatform().
 */
export async function getLoginCandidates(email: string, q: Queryable = db): Promise<LoginCandidate[]> {
  const { rows } = await q.query<LoginCandidate>(
    `SELECT ${USER_COLUMNS}, u.password_hash AS "passwordHash",
            u.project_id AS "projectId", p.name AS "projectName", COALESCE(p.is_active, true) AS "projectActive"
       FROM users u LEFT JOIN projects p ON p.id = u.project_id
      WHERE u.email = $1
      ORDER BY p.name NULLS FIRST`,
    [email.trim().toLowerCase()],
  );
  return rows;
}

/** Where the Super Admin lands after signing in: the project of their latest session, if still active. */
export async function lastProjectOf(userId: string, q: Queryable = db): Promise<string | null> {
  const { rows } = await q.query<{ id: string }>(
    `SELECT p.id FROM sessions s JOIN projects p ON p.id = s.project_id
      WHERE s.user_id = $1 AND p.is_active
      ORDER BY s.created_at DESC LIMIT 1`,
    [userId],
  );
  return rows[0]?.id ?? null;
}

export async function getUserCentreIds(userId: string, q: Queryable = db): Promise<string[]> {
  const { rows } = await q.query<{ centreId: string }>(
    `SELECT centre_id AS "centreId" FROM user_centres WHERE user_id = $1`,
    [userId],
  );
  return rows.map((r) => r.centreId);
}

export async function getSuperAdmin(q: Queryable = db): Promise<User | null> {
  const { rows } = await q.query<User>(`SELECT ${USER_COLUMNS} FROM users u WHERE u.role = 'super_admin'`);
  return rows[0] ?? null;
}

export interface CreateUserInput {
  name: string;
  email: string;
  phone?: string | null;
  passwordHash: string;
  role: Role;
  createdBy: string | null;
}

export async function insertUser(q: Queryable, input: CreateUserInput): Promise<User> {
  const { rows } = await q.query<User>(
    `INSERT INTO users AS u (name, email, phone, password_hash, role, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${USER_COLUMNS}`,
    [
      input.name.trim(),
      input.email.trim().toLowerCase(),
      input.phone ?? null,
      input.passwordHash,
      input.role,
      input.createdBy,
    ],
  );
  return rows[0];
}

export async function setUserPassword(q: Queryable, userId: string, passwordHash: string): Promise<void> {
  await q.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [userId, passwordHash]);
}

export async function touchLastLogin(userId: string, q: Queryable = db): Promise<void> {
  await q.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [userId]);
}

export async function setUserCentres(q: Queryable, userId: string, centreIds: string[]): Promise<void> {
  // Keep existing rows (and their round-robin cursor); add new; remove unlinked.
  await q.query(`DELETE FROM user_centres WHERE user_id = $1 AND NOT (centre_id = ANY($2::uuid[]))`, [
    userId,
    centreIds,
  ]);
  await q.query(
    `INSERT INTO user_centres (user_id, centre_id)
     SELECT $1, unnest($2::uuid[])
     ON CONFLICT (user_id, centre_id) DO NOTHING`,
    [userId, centreIds],
  );
}
