import "server-only";
import type { z } from "zod";
import { hashPassword } from "@/lib/auth/password";
import { canManageRole, ROLE_LABEL } from "@/lib/auth/roles";
import type { SessionUser } from "@/lib/auth/session";
import { writeAudit } from "@/lib/db/queries/audit";
import { enqueueOutbox } from "@/lib/db/queries/outbox";
import { revokeAllSessionsForUser } from "@/lib/db/queries/sessions";
import { lockOpenLeadsOf, setUserActive, updateUserProfile } from "@/lib/db/queries/user-admin";
import { insertUser, setUserCentres, setUserPassword } from "@/lib/db/queries/users";
import { isUniqueViolation } from "@/lib/db/sql";
import { withTransaction } from "@/lib/db/tx";
import { badRequest, conflict, forbidden } from "@/lib/errors";
import { assertAssignableCaller, loadManagedUser } from "@/lib/services/access";
import { assignLeadsTx } from "@/lib/services/leads";
import type { createUserSchema, deactivateSchema, updateUserSchema } from "@/lib/validation/users";

type Meta = { ip: string | null };

/** Centre rules: Callers need ≥1 centre; a centre-scoped Admin can only use their own centres. */
function checkCentres(actor: SessionUser, role: "admin" | "caller", centreIds: string[]) {
  if (role === "caller" && centreIds.length === 0) throw badRequest("A Caller must belong to at least one centre.");
  if (actor.role === "admin" && actor.centreIds.length > 0 && centreIds.some((c) => !actor.centreIds.includes(c))) {
    throw forbidden("You can only use your own centres.");
  }
}

const emailTaken = (err: unknown) => isUniqueViolation(err, "users_email_uq");

export async function createUser(actor: SessionUser, input: z.infer<typeof createUserSchema>, meta: Meta) {
  if (!canManageRole(actor.role, input.role)) throw forbidden(`You can't create ${ROLE_LABEL[input.role]} accounts.`);
  checkCentres(actor, input.role, input.centreIds);
  const passwordHash = await hashPassword(input.password);
  try {
    return await withTransaction(async (tx) => {
      const user = await insertUser(tx, {
        name: input.name,
        email: input.email,
        phone: input.phone,
        passwordHash,
        role: input.role,
        createdBy: actor.id,
      });
      await setUserCentres(tx, user.id, input.centreIds);
      await writeAudit(tx, {
        actorId: actor.id,
        entityType: "user",
        entityId: user.id,
        action: "create",
        diff: { role: [null, input.role], centreIds: [null, input.centreIds] },
        ip: meta.ip,
      });
      await enqueueOutbox(tx, "user", user.id);
      return { id: user.id };
    });
  } catch (err) {
    if (emailTaken(err)) throw conflict("Another user already has this email.");
    throw err;
  }
}

export async function updateUser(
  actor: SessionUser,
  id: string,
  changes: z.infer<typeof updateUserSchema>,
  meta: Meta,
) {
  const target = await loadManagedUser(actor, id);
  if (changes.centreIds) {
    checkCentres(actor, target.role as "admin" | "caller", changes.centreIds);
    // A scoped Admin must not drop centres they can't see (other Admins' centres stay as they were).
    if (actor.role === "admin" && actor.centreIds.length > 0) {
      const hidden = target.centreIds.filter((c) => !actor.centreIds.includes(c));
      changes.centreIds = [...new Set([...changes.centreIds, ...hidden])];
    }
  }
  try {
    await withTransaction(async (tx) => {
      await updateUserProfile(tx, id, changes);
      if (changes.centreIds) await setUserCentres(tx, id, changes.centreIds);
      const diff: Record<string, unknown> = {};
      for (const k of ["name", "email", "phone"] as const) {
        if (changes[k] !== undefined && changes[k] !== target[k]) diff[k] = [target[k], changes[k]];
      }
      if (changes.centreIds) diff.centreIds = [target.centreIds, changes.centreIds];
      await writeAudit(tx, {
        actorId: actor.id,
        entityType: "user",
        entityId: id,
        action: "update",
        diff,
        ip: meta.ip,
      });
      await enqueueOutbox(tx, "user", id);
    });
  } catch (err) {
    if (emailTaken(err)) throw conflict("Another user already has this email.");
    throw err;
  }
}

export async function setPassword(actor: SessionUser, id: string, password: string, meta: Meta) {
  await loadManagedUser(actor, id);
  const hash = await hashPassword(password);
  await withTransaction(async (tx) => {
    await setUserPassword(tx, id, hash);
    await revokeAllSessionsForUser(id, tx);
    await writeAudit(tx, {
      actorId: actor.id,
      entityType: "user",
      entityId: id,
      action: "password_reset",
      ip: meta.ip,
    });
  });
}

/** Ends every session (and so every push subscription) of a user — e.g. a lost phone. */
export async function signOutEverywhere(actor: SessionUser, id: string, meta: Meta): Promise<{ ok: true }> {
  if (id === actor.id) throw badRequest("Use Sign out on each of your own devices instead.");
  await loadManagedUser(actor, id);
  await withTransaction(async (tx) => {
    await revokeAllSessionsForUser(id, tx);
    await writeAudit(tx, {
      actorId: actor.id,
      entityType: "user",
      entityId: id,
      action: "sign_out_everywhere",
      ip: meta.ip,
    });
  });
  return { ok: true };
}

/**
 * Soft delete. Sessions end immediately. A Caller's open leads must be reassigned in the
 * same transaction — to a chosen Caller or round-robin across each lead's centre.
 */
export async function deactivateUser(
  actor: SessionUser,
  id: string,
  body: z.infer<typeof deactivateSchema>,
  meta: Meta,
): Promise<{ reassigned: number; leftUnassigned: number }> {
  if (id === actor.id) throw badRequest("You can't deactivate yourself.");
  const target = await loadManagedUser(actor, id);
  if (!target.isActive) return { reassigned: 0, leftUnassigned: 0 };
  if (body.reassign?.mode === "user") {
    if (body.reassign.userId === id) throw badRequest("Choose a different Caller to take over the leads.");
    await assertAssignableCaller(actor, body.reassign.userId);
  }

  return withTransaction(async (tx) => {
    let result = { updated: 0, leftUnassigned: 0 };
    if (target.role === "caller") {
      const open = await lockOpenLeadsOf(tx, id);
      if (open.length > 0) {
        if (!body.reassign) {
          throw badRequest(`${target.name} has ${open.length} open lead(s). Choose who takes them over.`, {
            openLeads: open.length,
          });
        }
        const leads = open.map((l) => ({ ...l, fullName: "", assignedTo: id }));
        result = await assignLeadsTx(tx, actor, leads, body.reassign, "deactivation", { excludeUserIds: [id] });
      }
    }
    await setUserActive(tx, id, false, actor.id);
    await revokeAllSessionsForUser(id, tx);
    await writeAudit(tx, {
      actorId: actor.id,
      entityType: "user",
      entityId: id,
      action: "deactivate",
      diff: { reassign: body.reassign ?? null, reassigned: result.updated, leftUnassigned: result.leftUnassigned },
      ip: meta.ip,
    });
    await enqueueOutbox(tx, "user", id);
    return { reassigned: result.updated, leftUnassigned: result.leftUnassigned };
  });
}

export async function reactivateUser(actor: SessionUser, id: string, meta: Meta) {
  const target = await loadManagedUser(actor, id);
  if (target.isActive) return;
  await withTransaction(async (tx) => {
    await setUserActive(tx, id, true, actor.id);
    await writeAudit(tx, { actorId: actor.id, entityType: "user", entityId: id, action: "reactivate", ip: meta.ip });
    await enqueueOutbox(tx, "user", id);
  });
}
