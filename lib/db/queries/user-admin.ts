import type { Role } from "@/lib/auth/roles";
import { db, type Queryable } from "@/lib/db/pool";

/** User management queries (Super Admin manages Admins; Admins manage Callers). */

export interface UserListRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  isActive: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  centreIds: string[];
  centreNames: string[];
  openLeads: number;
  createdByName: string | null;
}

/**
 * Users visible to a manager. Super Admin: every Admin and Caller.
 * Admin: Callers only — those sharing one of the Admin's centres, or all Callers if the Admin is unscoped.
 */
export async function listManagedUsers(
  viewer: { role: Role; centreIds: string[] },
  opts: { includeInactive?: boolean; role?: Role } = {},
  q: Queryable = db,
): Promise<UserListRow[]> {
  const roles: Role[] = viewer.role === "super_admin" ? ["admin", "caller"] : ["caller"];
  const filterRoles = opts.role ? roles.filter((r) => r === opts.role) : roles;
  const scoped = viewer.role === "admin" && viewer.centreIds.length > 0;
  const { rows } = await q.query<UserListRow>(
    `SELECT u.id, u.name, u.email, u.phone, u.role, u.is_active AS "isActive", u.last_login_at AS "lastLoginAt",
            u.created_at AS "createdAt", cb.name AS "createdByName",
            COALESCE(array_agg(c.id::text ORDER BY c.sort_order) FILTER (WHERE c.id IS NOT NULL), '{}') AS "centreIds",
            COALESCE(array_agg(c.name ORDER BY c.sort_order) FILTER (WHERE c.id IS NOT NULL), '{}') AS "centreNames",
            (SELECT count(*)::int FROM leads l WHERE l.assigned_to = u.id AND NOT l.is_closed) AS "openLeads"
       FROM users u
       LEFT JOIN user_centres uc ON uc.user_id = u.id
       LEFT JOIN centres c ON c.id = uc.centre_id
       LEFT JOIN users cb ON cb.id = u.created_by
      WHERE u.role = ANY($1::text[])
        AND ($2 OR u.is_active)
        AND (NOT $3 OR EXISTS (SELECT 1 FROM user_centres x WHERE x.user_id = u.id AND x.centre_id = ANY($4::uuid[])))
      GROUP BY u.id, cb.name
      ORDER BY u.is_active DESC, u.role, lower(u.name)`,
    [filterRoles, opts.includeInactive ?? true, scoped, viewer.centreIds],
  );
  return rows;
}

export interface CallerOption {
  id: string;
  name: string;
  centreIds: string[];
}

/** Active Callers for assignee pickers; optionally only those in any of `centreIds`. */
export async function listActiveCallers(centreIds: string[] | null, q: Queryable = db): Promise<CallerOption[]> {
  const { rows } = await q.query<CallerOption>(
    `SELECT u.id, u.name,
            COALESCE(array_agg(uc.centre_id::text) FILTER (WHERE uc.centre_id IS NOT NULL), '{}') AS "centreIds"
       FROM users u LEFT JOIN user_centres uc ON uc.user_id = u.id
      WHERE u.role = 'caller' AND u.is_active
        AND ($1::uuid[] IS NULL OR EXISTS (
              SELECT 1 FROM user_centres x WHERE x.user_id = u.id AND x.centre_id = ANY($1::uuid[])))
      GROUP BY u.id
      ORDER BY lower(u.name)`,
    [centreIds],
  );
  return rows;
}

export async function updateUserProfile(
  q: Queryable,
  id: string,
  changes: { name?: string; email?: string; phone?: string | null },
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [id];
  if (changes.name !== undefined) sets.push(`name = $${params.push(changes.name.trim())}`);
  if (changes.email !== undefined) sets.push(`email = $${params.push(changes.email.trim().toLowerCase())}`);
  if (changes.phone !== undefined) sets.push(`phone = $${params.push(changes.phone)}`);
  if (sets.length) await q.query(`UPDATE users SET ${sets.join(", ")} WHERE id = $1`, params);
}

export async function setUserActive(q: Queryable, id: string, active: boolean, by: string): Promise<void> {
  await q.query(
    `UPDATE users SET is_active = $2,
            deactivated_at = CASE WHEN $2 THEN NULL ELSE now() END,
            deactivated_by = CASE WHEN $2 THEN NULL ELSE $3::uuid END
      WHERE id = $1`,
    [id, active, by],
  );
}

/** Open (not closed) leads owned by a user, locked, for reassignment on deactivation. */
export async function lockOpenLeadsOf(
  tx: Queryable,
  userId: string,
): Promise<{ id: string; centreId: string | null; programId: string | null; sourceId: string }[]> {
  const { rows } = await tx.query<{ id: string; centreId: string | null; programId: string | null; sourceId: string }>(
    `SELECT id, centre_id AS "centreId", program_id AS "programId", source_id AS "sourceId"
       FROM leads WHERE assigned_to = $1 AND NOT is_closed ORDER BY created_at FOR UPDATE`,
    [userId],
  );
  return rows;
}
