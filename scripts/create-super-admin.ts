/**
 * npm run create-super-admin -- --email owner@institute.in --name "Owner Name"
 *   Creates THE Super Admin (only one can exist). Prompts for the password unless --password is given.
 *
 * npm run create-super-admin -- --reset
 *   Sets a new password for the existing Super Admin and signs out all of their sessions.
 */
import "./_load-env";
import { z } from "zod";
import { hashPassword, PASSWORD_MIN_LENGTH } from "@/lib/auth/password";
import { getPool, withProject } from "@/lib/db/pool";
import { firstProjectId } from "@/lib/db/queries/projects";
import { writeAudit } from "@/lib/db/queries/audit";
import { revokeAllSessionsForUser } from "@/lib/db/queries/sessions";
import { getSuperAdmin, insertUser, setUserPassword } from "@/lib/db/queries/users";
import { withTransaction } from "@/lib/db/tx";
import { ask, parseArgs } from "./_cli";

async function readPassword(given?: string): Promise<string> {
  const password = given ?? (await ask("Password: ", { hidden: true }));
  if (password.length < PASSWORD_MIN_LENGTH)
    throw new Error(`Password must be at least ${PASSWORD_MIN_LENGTH} characters.`);
  if (!given) {
    const again = await ask("Repeat password: ", { hidden: true });
    if (again !== password) throw new Error("Passwords do not match.");
  }
  return password;
}

/** Audit rows live in a project; command-line actions are recorded in the first one. */
async function auditInFirstProject(userId: string, action: string) {
  const projectId = await firstProjectId();
  if (!projectId) return;
  await withProject(projectId, () =>
    withTransaction((tx) => writeAudit(tx, { actorId: null, entityType: "user", entityId: userId, action })),
  );
}

async function main() {
  const args = parseArgs();
  const existing = await getSuperAdmin();

  if (args.reset) {
    if (!existing) throw new Error("No Super Admin exists yet. Run without --reset to create one.");
    console.log(`Resetting password for ${existing.email}`);
    const hash = await hashPassword(await readPassword(args.password));
    await withTransaction(async (tx) => {
      await setUserPassword(tx, existing.id, hash);
      await revokeAllSessionsForUser(existing.id, tx);
    });
    await auditInFirstProject(existing.id, "password_reset_cli");
    console.log("Password updated. All existing sessions were signed out.");
    return;
  }

  if (existing)
    throw new Error(`A Super Admin already exists (${existing.email}). Use --reset to change the password.`);

  const email = z.email().parse((args.email ?? (await ask("Email: "))).toLowerCase());
  const name = z
    .string()
    .min(2)
    .parse(args.name ?? (await ask("Full name: ")));
  const hash = await hashPassword(await readPassword(args.password));

  // The Super Admin belongs to no project (they work in all of them).
  const user = await withTransaction((tx) =>
    insertUser(tx, { name, email, passwordHash: hash, role: "super_admin", createdBy: null }),
  );
  await auditInFirstProject(user.id, "create_super_admin_cli");
  console.log(`Super Admin created: ${user.email}`);
}

main()
  .catch((err) => {
    console.error(err instanceof z.ZodError ? z.prettifyError(err) : err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => getPool().end());
