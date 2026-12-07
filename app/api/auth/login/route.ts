import { z } from "zod";
import { route } from "@/lib/api";
import { assertSameOrigin } from "@/lib/auth/csrf";
import { verifyPassword } from "@/lib/auth/password";
import { homePathFor } from "@/lib/auth/roles";
import { startSession } from "@/lib/auth/session";
import { asPlatform, db, withProject } from "@/lib/db/pool";
import { writeAudit } from "@/lib/db/queries/audit";
import { clearRateLimit, hitRateLimit } from "@/lib/db/queries/rate-limits";
import { getLoginCandidates, lastProjectOf, touchLastLogin, type LoginCandidate } from "@/lib/db/queries/users";
import { tooManyRequests, unauthorized } from "@/lib/errors";

const WINDOW_SECONDS = 15 * 60;
const MAX_PER_IP = 30;
const MAX_PER_EMAIL = 8;

const Body = z.object({
  email: z
    .email()
    .max(254)
    .transform((v) => v.trim().toLowerCase()),
  password: z.string().min(1).max(200),
  /** Second step when the email and password match accounts in several projects. */
  projectId: z.union([z.uuid(), z.literal("platform")]).optional(),
});

/** Audit rows live in a project; the Super Admin's go to the project they work in. */
function auditIn(projectId: string | null, fn: () => Promise<unknown>) {
  return projectId ? withProject(projectId, fn) : Promise.resolve();
}

export const POST = route({ auth: "public", body: Body }, async ({ req, body, ip, requestId }) => {
  // No session yet, so CSRF protection for login is the same-origin check.
  assertSameOrigin(req);

  const ipKey = `login:ip:${ip ?? "unknown"}`;
  const emailKey = `login:email:${body.email}`;
  const [byIp, byEmail] = await Promise.all([
    hitRateLimit(ipKey, WINDOW_SECONDS),
    hitRateLimit(emailKey, WINDOW_SECONDS),
  ]);
  if (byIp.hits > MAX_PER_IP || byEmail.hits > MAX_PER_EMAIL) {
    const resetAt = Math.max(new Date(byIp.resetAt).getTime(), new Date(byEmail.resetAt).getTime());
    const retry = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
    throw tooManyRequests(`Too many sign-in attempts. Try again in ${Math.ceil(retry / 60)} minute(s).`, retry);
  }

  const candidates = await asPlatform(() => getLoginCandidates(body.email));
  const matches: LoginCandidate[] = [];
  if (candidates.length === 0) await verifyPassword(body.password, undefined); // same timing either way
  for (const c of candidates) if (await verifyPassword(body.password, c.passwordHash)) matches.push(c);
  const usable = matches.filter((c) => c.isActive && c.projectActive);

  if (usable.length === 0) {
    for (const c of candidates)
      await auditIn(c.projectId, () =>
        writeAudit(db, { actorId: c.id, entityType: "user", entityId: c.id, action: "login_failed", ip }),
      );
    // One message for every failure, so the form doesn't reveal which emails exist or are deactivated.
    throw unauthorized("Incorrect email or password.");
  }

  // The same email and password in several projects: ask which one to open.
  const key = (c: LoginCandidate) => c.projectId ?? "platform";
  const user = body.projectId ? usable.find((c) => key(c) === body.projectId) : usable.length === 1 && usable[0];
  if (!user) {
    return {
      chooseProject: usable.map((c) => ({
        projectId: key(c),
        projectName: c.projectName ?? "All projects",
        role: c.role,
      })),
    };
  }

  // The Super Admin returns to the project they last worked in (or the project list).
  const projectId = user.projectId ?? (await asPlatform(() => lastProjectOf(user.id)));
  await startSession(db, user.id, projectId, { ip, userAgent: req.headers.get("user-agent") });
  await Promise.all([
    user.projectId ? withProject(user.projectId, () => touchLastLogin(user.id)) : touchLastLogin(user.id),
    clearRateLimit(emailKey),
    auditIn(projectId, () =>
      writeAudit(db, {
        actorId: user.id,
        entityType: "user",
        entityId: user.id,
        action: "login",
        ip,
        diff: { requestId },
      }),
    ),
  ]);

  return {
    user: { id: user.id, name: user.name, role: user.role },
    redirectTo: projectId ? homePathFor(user.role) : "/platform",
  };
});
