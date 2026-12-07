/**
 * npm run migrate — applies pending db/migrations/NNN_name.sql files in order.
 * Each file runs in its own transaction and is recorded in schema_migrations with a checksum.
 * A session advisory lock stops two deploys migrating at the same time.
 */
import "./_load-env";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { connect, getPool } from "@/lib/db/pool";

const MIGRATIONS_DIR = path.join(process.cwd(), "db", "migrations");
const LOCK_KEY = 728_331_001; // arbitrary constant for pg_advisory_lock

async function main() {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{3,}_.+\.sql$/.test(f))
    .sort();

  const client = await connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename    text PRIMARY KEY,
        checksum    text NOT NULL,
        applied_at  timestamptz NOT NULL DEFAULT now()
      )`);

    const { rows } = await client.query<{ filename: string; checksum: string }>(
      "SELECT filename, checksum FROM schema_migrations",
    );
    const applied = new Map(rows.map((r) => [r.filename, r.checksum]));

    let count = 0;
    for (const file of files) {
      const sql = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const previous = applied.get(file);
      if (previous) {
        if (previous !== checksum) {
          console.warn(`! ${file} has changed since it was applied. Add a new migration instead of editing it.`);
        }
        continue;
      }
      process.stdout.write(`→ applying ${file} ... `);
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)", [file, checksum]);
        await client.query("COMMIT");
        console.log("done");
        count++;
      } catch (err) {
        await client.query("ROLLBACK");
        console.log("FAILED");
        throw err;
      }
    }
    console.log(count === 0 ? "Database is up to date." : `Applied ${count} migration(s).`);
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
    client.release();
    await getPool().end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
