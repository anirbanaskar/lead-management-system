import "server-only";
import { canManageRole, isAdminRole, type Role } from "@/lib/auth/roles";
import type { SessionUser } from "@/lib/auth/session";
import { db, type Queryable } from "@/lib/db/pool";
import { getUserById, getUserCentreIds } from "@/lib/db/queries/users";
import { badRequest, forbidden, notFound } from "@/lib/errors";

/** Can `actor` work with a centre? Super Admin and unscoped Admins: any. Others: their own centres. */
export function canUseCentre(actor: SessionUser, centreId: string | null): boolean {
  if (actor.role === "super_admin") return true;
  if (actor.role === "admin" && actor.centreIds.length === 0) return true;
  return centreId !== null && actor.centreIds.includes(centreId);
}

export function assertCentreAllowed(actor: SessionUser, centreId: string | null): void {
  if (!canUseCentre(actor, centreId)) throw forbidden("You can only work with leads in your own centres.");
}

/** Manager → user rule: role hierarchy, plus centre overlap for centre-scoped Admins. */
export function canManageUser(actor: SessionUser, target: { role: Role; centreIds: string[] }): boolean {
  if (!canManageRole(actor.role, target.role)) return false;
  if (actor.role === "super_admin" || actor.centreIds.length === 0) return true;
  return target.centreIds.some((c) => actor.centreIds.includes(c));
}

export async function loadManagedUser(actor: SessionUser, userId: string, q: Queryable = db) {
  const user = await getUserById(userId, q);
  if (!user || user.role === "super_admin") throw notFound("User not found.");
  const centreIds = await getUserCentreIds(userId, q);
  if (!canManageUser(actor, { role: user.role, centreIds })) throw forbidden();
  return { ...user, centreIds };
}

/** The user an Admin wants to hand leads to: an active Caller the Admin is allowed to manage. */
export async function assertAssignableCaller(
  actor: SessionUser,
  userId: string,
  q: Queryable = db,
): Promise<{ id: string; name: string }> {
  if (!isAdminRole(actor.role)) throw forbidden();
  const user = await getUserById(userId, q);
  if (!user || user.role !== "caller") throw badRequest("Leads can only be assigned to a Caller.");
  if (!user.isActive) throw badRequest(`${user.name} is deactivated.`);
  const centreIds = await getUserCentreIds(userId, q);
  if (!canManageUser(actor, { role: "caller", centreIds })) throw forbidden("That Caller isn't in your centres.");
  return { id: user.id, name: user.name };
}
