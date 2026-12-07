import "server-only";
import { redirect } from "next/navigation";
import { homePathFor, type Role } from "@/lib/auth/roles";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";

/** For Server Components / pages. API routes use `route({ roles })` in lib/api.ts instead. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return user;
}

/** Signed in but wrong role → sent to their own home page rather than shown an error. */
export async function requireRole(...roles: Role[]): Promise<SessionUser> {
  const user = await requireUser();
  if (!roles.includes(user.role)) redirect(homePathFor(user.role));
  return user;
}
