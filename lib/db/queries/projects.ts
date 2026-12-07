import { asPlatform, db, type Queryable } from "@/lib/db/pool";

/** Project queries run across projects: call them inside asPlatform() (the two below do it themselves). */

/** Active projects, oldest first. */
export async function activeProjectIds(): Promise<string[]> {
  const { rows } = await asPlatform(() =>
    db.query<{ id: string }>(`SELECT id FROM projects WHERE is_active ORDER BY created_at, id`),
  );
  return rows.map((r) => r.id);
}

/**
 * The first project created (the original install, "Main" after migration 011). The server-file
 * integrations (website webhook secret, Google Sheet) belong to it until Milestone 10b.
 */
export async function firstProjectId(): Promise<string | null> {
  const { rows } = await asPlatform(() =>
    db.query<{ id: string }>(`SELECT id FROM projects ORDER BY created_at, id LIMIT 1`),
  );
  return rows[0]?.id ?? null;
}

export interface ProjectSummary {
  id: string;
  name: string;
  isActive: boolean;
  createdAt: Date;
  users: number;
  admins: number;
  leads: number;
  lastLeadAt: Date | null;
}

export async function listProjects(q: Queryable = db): Promise<ProjectSummary[]> {
  const { rows } = await q.query<ProjectSummary>(
    `SELECT p.id, p.name, p.is_active AS "isActive", p.created_at AS "createdAt",
            (SELECT count(*)::int FROM users u WHERE u.project_id = p.id AND u.is_active) AS users,
            (SELECT count(*)::int FROM users u WHERE u.project_id = p.id AND u.is_active AND u.role = 'admin') AS admins,
            (SELECT count(*)::int FROM leads l WHERE l.project_id = p.id) AS leads,
            (SELECT max(l.created_at) FROM leads l WHERE l.project_id = p.id) AS "lastLeadAt"
       FROM projects p
      ORDER BY p.is_active DESC, lower(p.name)`,
  );
  return rows;
}

export async function getProject(id: string, q: Queryable = db) {
  const { rows } = await q.query<{ id: string; name: string; isActive: boolean }>(
    `SELECT id, name, is_active AS "isActive" FROM projects WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function insertProject(q: Queryable, name: string, createdBy: string): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO projects (name, created_by) VALUES ($1, $2) RETURNING id`,
    [name.trim(), createdBy],
  );
  return rows[0].id;
}

/** Default classes, programs, sources, stages, call statuses, WhatsApp and Sheets rows (migration 011). */
export async function seedProject(q: Queryable, id: string): Promise<void> {
  await q.query(`SELECT seed_project($1)`, [id]);
}

export async function updateProjectRow(q: Queryable, id: string, changes: { name?: string; isActive?: boolean }) {
  await q.query(`UPDATE projects SET name = COALESCE($2, name), is_active = COALESCE($3, is_active) WHERE id = $1`, [
    id,
    changes.name?.trim() ?? null,
    changes.isActive ?? null,
  ]);
}

/** Deactivating a project signs its people out (the Super Admin's sessions just leave it). */
export async function endProjectSessions(q: Queryable, id: string): Promise<void> {
  await q.query(
    `UPDATE sessions s SET revoked_at = now()
       FROM users u
      WHERE u.id = s.user_id AND u.project_id = $1 AND s.revoked_at IS NULL`,
    [id],
  );
  await q.query(`UPDATE sessions SET project_id = NULL WHERE project_id = $1 AND revoked_at IS NULL`, [id]);
}
