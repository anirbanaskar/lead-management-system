import { db, type Queryable } from "@/lib/db/pool";

/** id → name for users mentioned inside timeline payloads. */
export async function getUserNames(ids: string[], q: Queryable = db): Promise<Record<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return {};
  const { rows } = await q.query<{ id: string; name: string }>(
    `SELECT id, name FROM users WHERE id = ANY($1::uuid[])`,
    [unique],
  );
  return Object.fromEntries(rows.map((r) => [r.id, r.name]));
}
