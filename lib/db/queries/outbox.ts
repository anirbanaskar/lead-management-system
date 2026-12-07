import type { Queryable } from "@/lib/db/pool";

/**
 * Transactional outbox for the Google Sheets backup (processed in Milestone 6).
 * Always call with the same transaction client as the write it describes.
 *  - lead / user: "upsert"; the processor re-reads the current row, so payload stays small.
 *  - call / stage_history: "append"; payload is the row as written.
 */
export type OutboxEntity = "lead" | "call" | "stage_history" | "user";

export async function enqueueOutbox(
  tx: Queryable,
  entityType: OutboxEntity,
  entityId: string,
  payload: Record<string, unknown> = {},
): Promise<void> {
  const operation = entityType === "lead" || entityType === "user" ? "upsert" : "append";
  await tx.query(`INSERT INTO sync_outbox (entity_type, entity_id, operation, payload) VALUES ($1, $2, $3, $4)`, [
    entityType,
    entityId,
    operation,
    JSON.stringify(payload),
  ]);
}

/** Many leads at once (bulk assign / bulk stage). */
export async function enqueueLeadUpserts(tx: Queryable, leadIds: string[]): Promise<void> {
  if (leadIds.length === 0) return;
  await tx.query(
    `INSERT INTO sync_outbox (entity_type, entity_id, operation)
     SELECT 'lead', id, 'upsert' FROM unnest($1::uuid[]) AS id`,
    [leadIds],
  );
}
