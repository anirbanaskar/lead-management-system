/**
 * npm run db:check — verifies DATABASE_URL works and shows which migrations are applied.
 * Read-only. Useful right after setting env vars locally or on the server (ENV_FILE=/etc/lms/lms.env).
 */
import "./_load-env";
import { getPool } from "@/lib/db/pool";

// Read-only checks as the database owner (the app role can't read schema_migrations).
const db = { query: <R extends object>(text: string) => getPool().query<R & import("pg").QueryResultRow>(text) };

async function main() {
  const started = Date.now();
  const { rows: v } = await db.query<{ version: string; db: string }>(
    "SELECT split_part(version(), ' on ', 1) AS version, current_database() AS db",
  );
  console.log(`Connected to "${v[0].db}" in ${Date.now() - started} ms (${v[0].version})`);

  const { rows: tables } = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'",
  );
  const { rows: hasMigrations } = await db.query<{ ok: boolean }>(
    "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS ok",
  );
  if (!hasMigrations[0].ok) {
    console.log(`Tables in public schema: ${tables[0].n}. No migrations applied yet — run: npm run migrate`);
    return;
  }
  const { rows: applied } = await db.query<{ filename: string; applied_at: Date }>(
    "SELECT filename, applied_at FROM schema_migrations ORDER BY filename",
  );
  console.log(`Tables: ${tables[0].n}. Applied migrations:`);
  for (const m of applied) console.log(`  ${m.filename}  (${m.applied_at.toISOString()})`);
}

main()
  .catch((err) => {
    console.error("Database check failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => getPool().end());
