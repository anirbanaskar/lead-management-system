import type { PoolClient } from "pg";
import { connectAndBegin } from "@/lib/db/pool";
import { logger } from "@/lib/logger";

/**
 * Run `fn` inside BEGIN/COMMIT on one client, limited to the current project. Any throw rolls back.
 * Pass the client (`tx`) to query functions: `await insertCall(tx, ...)`.
 */
export async function withTransaction<T>(fn: (tx: PoolClient) => Promise<T>, begin = "BEGIN"): Promise<T> {
  const client = await connectAndBegin(begin);
  try {
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      logger.error("rollback failed", { err: rollbackErr });
    }
    throw err;
  } finally {
    client.release();
  }
}
