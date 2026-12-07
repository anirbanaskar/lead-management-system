import type { Queryable } from "@/lib/db/pool";

export interface AuditEntry {
  actorId: string | null;
  entityType: string;
  entityId?: string | null;
  action: string;
  diff?: Record<string, unknown> | null;
  ip?: string | null;
}

export async function writeAudit(q: Queryable, e: AuditEntry): Promise<void> {
  await q.query(
    `INSERT INTO audit_log (actor_id, entity_type, entity_id, action, diff, ip)
     VALUES ($1, $2, $3, $4, $5, $6::inet)`,
    [e.actorId, e.entityType, e.entityId ?? null, e.action, e.diff ? JSON.stringify(e.diff) : null, e.ip ?? null],
  );
}

/** Field-level diff for audit rows: { field: [old, new] } for changed fields only. */
export function diffObjects(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {};
  for (const key of Object.keys(after)) {
    const a = before[key];
    const b = after[key];
    const same =
      a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : JSON.stringify(a) === JSON.stringify(b);
    if (!same) out[key] = [a ?? null, b ?? null];
  }
  return out;
}
