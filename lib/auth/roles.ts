/**
 * Role hierarchy and permission rules. Pure functions (no I/O), safe to import on the client,
 * and the single place the Super Admin → Admin → Caller rules are written down.
 */

export const ROLES = ["super_admin", "admin", "caller"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  caller: "Caller",
};

const RANK: Record<Role, number> = { super_admin: 3, admin: 2, caller: 1 };

export const isAdminRole = (role: Role) => role === "admin" || role === "super_admin";
export const atLeast = (role: Role, min: Role) => RANK[role] >= RANK[min];

/** Who may create / deactivate a user of `targetRole`. Super Admins are never managed from the UI. */
export function canManageRole(actor: Role, targetRole: Role): boolean {
  if (targetRole === "super_admin") return false;
  if (actor === "super_admin") return true; // Admins and Callers
  if (actor === "admin") return targetRole === "caller";
  return false;
}

/** The roles an actor may create. */
export function creatableRoles(actor: Role): Role[] {
  return ROLES.filter((r) => canManageRole(actor, r));
}

/** Global settings (centres, stages, integrations) are Super Admin only. */
export const canManageGlobalSettings = (role: Role) => role === "super_admin";

/**
 * Taxonomy (call statuses, sources, programs): Super Admin always; Admins only while the
 * `admins_can_manage_taxonomy` setting is on.
 */
export function canManageTaxonomy(role: Role, adminsAllowed: boolean): boolean {
  return role === "super_admin" || (role === "admin" && adminsAllowed);
}

/** Admins see every centre unless they are linked to specific ones. Callers only see their own leads. */
export type Scope = { kind: "all" } | { kind: "centres"; centreIds: string[] } | { kind: "own"; userId: string };

export function scopeFor(user: { id: string; role: Role; centreIds: string[] }): Scope {
  if (user.role === "caller") return { kind: "own", userId: user.id };
  if (user.role === "admin" && user.centreIds.length > 0) return { kind: "centres", centreIds: user.centreIds };
  return { kind: "all" };
}

export function homePathFor(role: Role): string {
  return role === "caller" ? "/my-day" : "/dashboard";
}
