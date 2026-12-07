import "server-only";
import type { z } from "zod";
import { hashPassword } from "@/lib/auth/password";
import type { SessionUser } from "@/lib/auth/session";
import { asPlatform, db } from "@/lib/db/pool";
import { writeAudit } from "@/lib/db/queries/audit";
import {
  endProjectSessions,
  getProject,
  insertProject,
  listProjects,
  seedProject,
  updateProjectRow,
} from "@/lib/db/queries/projects";
import { setSessionProject } from "@/lib/db/queries/sessions";
import { insertUser } from "@/lib/db/queries/users";
import { withTransaction } from "@/lib/db/tx";
import { conflict, forbidden, notFound } from "@/lib/errors";
import type { createProjectSchema, updateProjectSchema } from "@/lib/validation/projects";

/**
 * Projects (Milestone 10): one per client, all on this install. Only the Super Admin (the
 * platform owner) sees this; everyone else works inside their own project.
 */

function assertOwner(user: SessionUser) {
  if (user.role !== "super_admin") throw forbidden();
}

const isUnique = (err: unknown, constraint: string) =>
  (err as { code?: string; constraint?: string }).code === "23505" &&
  (err as { constraint?: string }).constraint === constraint;

export async function listAllProjects(user: SessionUser) {
  assertOwner(user);
  return asPlatform(() => listProjects());
}

/** Creates the project with its default lists and its first Admin. */
export async function createProject(
  user: SessionUser,
  input: z.infer<typeof createProjectSchema>,
  meta: { ip: string | null },
) {
  assertOwner(user);
  const passwordHash = await hashPassword(input.admin.password);
  try {
    return await asPlatform(() =>
      withTransaction(async (tx) => {
        const id = await insertProject(tx, input.name, user.id);
        // The rest of this transaction belongs to the new project (column defaults, audit).
        await tx.query(`SELECT set_config('app.project_id', $1, true)`, [id]);
        await seedProject(tx, id);
        const admin = await insertUser(tx, {
          name: input.admin.name,
          email: input.admin.email,
          phone: input.admin.phone,
          passwordHash,
          role: "admin",
          createdBy: user.id,
        });
        await writeAudit(tx, {
          actorId: user.id,
          entityType: "project",
          entityId: id,
          action: "create",
          diff: { name: [null, input.name], admin: [null, input.admin.email] },
          ip: meta.ip,
        });
        await writeAudit(tx, {
          actorId: user.id,
          entityType: "user",
          entityId: admin.id,
          action: "create",
          diff: { role: [null, "admin"] },
          ip: meta.ip,
        });
        return { id };
      }),
    );
  } catch (err) {
    if (isUnique(err, "projects_name_uq")) throw conflict("A project with this name already exists.");
    throw err;
  }
}

export async function updateProject(
  user: SessionUser,
  id: string,
  changes: z.infer<typeof updateProjectSchema>,
  meta: { ip: string | null },
) {
  assertOwner(user);
  try {
    await asPlatform(() =>
      withTransaction(async (tx) => {
        const before = await getProject(id, tx);
        if (!before) throw notFound("Project not found.");
        await updateProjectRow(tx, id, changes);
        if (changes.isActive === false && before.isActive) await endProjectSessions(tx, id);
        await tx.query(`SELECT set_config('app.project_id', $1, true)`, [id]);
        await writeAudit(tx, {
          actorId: user.id,
          entityType: "project",
          entityId: id,
          action: changes.isActive === false ? "deactivate" : changes.isActive === true ? "reactivate" : "update",
          diff: {
            ...(changes.name !== undefined ? { name: [before.name, changes.name] } : {}),
            ...(changes.isActive !== undefined ? { isActive: [before.isActive, changes.isActive] } : {}),
          },
          ip: meta.ip,
        });
      }),
    );
  } catch (err) {
    if (isUnique(err, "projects_name_uq")) throw conflict("A project with this name already exists.");
    throw err;
  }
}

/** The Super Admin opens a project (or goes back to the project list with null). */
export async function switchProject(user: SessionUser, projectId: string | null) {
  assertOwner(user);
  if (projectId) {
    const p = await asPlatform(() => getProject(projectId));
    if (!p) throw notFound("Project not found.");
    if (!p.isActive) throw conflict("This project is deactivated. Reactivate it first.");
  }
  await setSessionProject(user.sessionId, projectId, db);
}
