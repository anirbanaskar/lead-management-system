import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { cache } from "react";
import type { Role } from "@/lib/auth/roles";
import {
  COOKIE_MAX_AGE_SECONDS,
  COOKIE_REFRESH_MARKER,
  csrfCookieName,
  isSecureCookie,
  sessionCookieName,
} from "@/lib/auth/cookies";
import { getEnv } from "@/lib/env";
import { asPlatform, setScopeResolver, type Queryable } from "@/lib/db/pool";
import { extendSession, getValidSession, insertSession, revokeSession } from "@/lib/db/queries/sessions";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  centreIds: string[];
  /** WhatsApp campaigns are switched on for the account. */
  waEnabled: boolean;
  /** This user may use WhatsApp campaigns (always true for the Super Admin). */
  waAccess: boolean;
  /** The project (client) this session works in. Null only for the Super Admin before picking one. */
  projectId: string | null;
  projectName: string | null;
  sessionId: string;
  csrfToken: string;
}

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

function ttlMs() {
  return getEnv().SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
}

/** Creates the DB session and sets both cookies. Call from a Route Handler only. */
export async function startSession(
  q: Queryable,
  userId: string,
  projectId: string | null,
  meta: { ip: string | null; userAgent: string | null },
): Promise<void> {
  const token = newToken();
  const csrfToken = newToken();
  await insertSession(q, {
    tokenHash: sha256(token),
    userId,
    projectId,
    csrfToken,
    ip: meta.ip,
    userAgent: meta.userAgent,
    expiresAt: new Date(Date.now() + ttlMs()),
  });
  const jar = await cookies();
  const common = { path: "/", secure: isSecureCookie(), sameSite: "lax" as const, maxAge: COOKIE_MAX_AGE_SECONDS };
  jar.set(sessionCookieName(), token, { ...common, httpOnly: true });
  // Readable by our JS so it can echo the value in the x-csrf-token header (double-submit,
  // and the server also checks it equals the token stored on the session).
  jar.set(csrfCookieName(), csrfToken, { ...common, httpOnly: false });
}

export async function endSession(sessionId: string | null): Promise<void> {
  if (sessionId) await revokeSession(sessionId);
  const jar = await cookies();
  jar.delete(sessionCookieName());
  jar.delete(csrfCookieName());
  jar.delete(COOKIE_REFRESH_MARKER);
}

/**
 * The signed-in user for this request, or null. Deduplicated per request with React cache().
 * Extends the session's idle expiry at most once an hour.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(sessionCookieName())?.value;
  if (!token) return null;
  const row = await asPlatform(() => getValidSession(sha256(token)));
  if (!row) return null;

  if (Date.now() - new Date(row.lastSeenAt).getTime() > 60 * 60 * 1000) {
    await asPlatform(() => extendSession(row.sessionId, new Date(Date.now() + ttlMs())));
  }

  return {
    id: row.userId,
    name: row.name,
    email: row.email,
    role: row.role,
    centreIds: row.centreIds,
    waEnabled: row.waEnabled,
    waAccess: row.waAccess,
    projectId: row.projectId,
    projectName: row.projectName,
    sessionId: row.sessionId,
    csrfToken: row.csrfToken,
  };
});

// Pages and server code that don't set a project explicitly use the signed-in session's.
setScopeResolver(async () => {
  const user = await getSessionUser();
  return user?.projectId ? { projectId: user.projectId } : null;
});
