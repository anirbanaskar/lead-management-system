import { AsyncLocalStorage } from "node:async_hooks";
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
import { getDbEnv } from "@/lib/env";
import { logger } from "@/lib/logger";

/**
 * One shared pg Pool per process (kept on globalThis so dev hot-reload doesn't leak pools).
 * Neon: use the *pooled* connection string (host contains `-pooler`). Neon can cold-start after
 * idle time, so acquiring a connection is retried once. Queries themselves are never retried:
 * re-running a write after a dropped connection could apply it twice.
 */

/** Anything that can run a query: the shared `db`, or a transaction client. */
export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]): Promise<QueryResult<R>>;
}

const globalForDb = globalThis as unknown as { __lmsPool?: Pool };

/** pg handles TLS through the `ssl` option; strip libpq-only params so they don't override it. */
function cleanConnectionString(url: string): string {
  const u = new URL(url);
  for (const p of ["sslmode", "channel_binding", "sslrootcert", "uselibpqcompat"]) u.searchParams.delete(p);
  return u.toString();
}

export function getPool(): Pool {
  if (globalForDb.__lmsPool) return globalForDb.__lmsPool;
  const env = getDbEnv();
  const pool = new Pool({
    connectionString: cleanConnectionString(env.DATABASE_URL),
    ssl: env.DATABASE_SSL === "require" ? { rejectUnauthorized: true } : false,
    max: env.DATABASE_POOL_MAX,
    connectionTimeoutMillis: env.DATABASE_CONNECT_TIMEOUT_MS,
    idleTimeoutMillis: 30_000,
    application_name: "admissions-crm",
  });
  pool.on("error", (err) => logger.error("pg pool idle client error", { err }));
  pool.on("connect", (client) => {
    // All SQL runs with UTC session time; IST conversion is explicit (AT TIME ZONE 'Asia/Kolkata').
    client.query("SET TIME ZONE 'UTC'").catch((err) => logger.error("failed to set session time zone", { err }));
  });
  globalForDb.__lmsPool = pool;
  return pool;
}

const TRANSIENT_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "57P01",
  "57P03",
  "08001",
  "08006",
]);

export function isTransientConnectError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { code?: string }).code;
  if (code && TRANSIENT_CODES.has(code)) return true;
  return /timeout exceeded when trying to connect|Connection terminated|connection timeout/i.test(err.message);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Acquire a client, retrying once on a transient connect failure (Neon cold start). */
export async function connect(): Promise<PoolClient> {
  const pool = getPool();
  try {
    return await pool.connect();
  } catch (err) {
    if (!isTransientConnectError(err)) throw err;
    logger.warn("db connect failed, retrying once", { err });
    await sleep(500);
    return pool.connect();
  }
}

// ---------------------------------------------------------------------------------------------
// Projects (Milestone 10). Every statement the app runs goes through `db` / `withTransaction`,
// which open a transaction as role `crm_app` with the current project set (migration 011). Row
// security then limits each table to that project. With no project set, project tables look
// empty and refuse writes — the safe failure.

/** Whose data a statement may touch: one project, or all of them (sign-in, job loops). */
export type DbScope = { projectId: string } | { platform: true } | { none: true };

const globalForScope = globalThis as unknown as {
  __lmsScope?: AsyncLocalStorage<DbScope>;
  __lmsScopeResolver?: () => Promise<DbScope | null>;
};
const scopeStore = (globalForScope.__lmsScope ??= new AsyncLocalStorage<DbScope>());

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Run `fn` with every query limited to one project. */
export function withProject<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  if (!UUID_RE.test(projectId)) throw new Error("withProject: not a project id");
  return scopeStore.run({ projectId }, fn);
}

/** Run `fn` across all projects. Only for sign-in, the project list and background job loops. */
export function asPlatform<T>(fn: () => Promise<T>): Promise<T> {
  return scopeStore.run({ platform: true }, fn);
}

/** Run `fn` with no project at all (project tables look empty), ignoring any signed-in session. */
export function withoutProject<T>(fn: () => Promise<T>): Promise<T> {
  return scopeStore.run({ none: true }, fn);
}

/**
 * Where a page request's project comes from when no scope was set explicitly: the signed-in
 * session (registered by lib/auth/session.ts, so this module stays free of Next imports).
 */
export function setScopeResolver(fn: () => Promise<DbScope | null>): void {
  globalForScope.__lmsScopeResolver = fn;
}

export async function currentScope(): Promise<DbScope | null> {
  const explicit = scopeStore.getStore();
  if (explicit) return explicit;
  const resolve = globalForScope.__lmsScopeResolver;
  if (!resolve) return null;
  try {
    return await resolve();
  } catch {
    return null; // outside a request (scripts, timers)
  }
}

/** The project the current code runs for, or null. */
export async function currentProjectId(): Promise<string | null> {
  const s = await currentScope();
  return s && "projectId" in s ? s.projectId : null;
}

/** Statements that start every app transaction (one round trip). Values are fixed or a checked UUID. */
export function scopePreamble(scope: DbScope | null): string {
  let sql = "SET LOCAL ROLE crm_app; SET LOCAL TIME ZONE 'UTC'";
  if (!scope || "none" in scope) return sql;
  if ("platform" in scope) sql += "; SET LOCAL app.platform = 'on'";
  else {
    if (!UUID_RE.test(scope.projectId)) throw new Error("invalid project id");
    sql += `; SET LOCAL app.project_id = '${scope.projectId}'`;
  }
  return sql;
}

/**
 * Acquire a client and BEGIN (optionally with an isolation level) + the scope preamble.
 * The scope is resolved *before* taking a connection: resolving it may itself query (the
 * session), and holding a connection while waiting for another can exhaust the pool.
 */
export async function connectAndBegin(begin = "BEGIN"): Promise<PoolClient> {
  const scope = await currentScope();
  const client = await connect();
  try {
    await client.query(`${begin}; ${scopePreamble(scope)}`);
  } catch (err) {
    client.release();
    throw err;
  }
  return client;
}

/**
 * A client kept outside a transaction (session advisory locks): role and project are set for the
 * session and reset when it is released. Prefer `db` / `withTransaction` everywhere else.
 */
export async function connectScoped(): Promise<PoolClient> {
  const scope = await currentScope();
  const client = await connect();
  try {
    await client.query(scopePreamble(scope).replaceAll("SET LOCAL", "SET"));
  } catch (err) {
    client.release();
    throw err;
  }
  const release = client.release.bind(client);
  client.release = ((err?: Error | boolean) => {
    client
      .query("RESET ROLE; RESET app.project_id; RESET app.platform")
      .then(() => release(err))
      .catch((e: Error) => release(e)); // drop the connection rather than reuse it half-reset
  }) as PoolClient["release"];
  return client;
}

/** Shared queryable for single statements (each in its own short scoped transaction). */
export const db: Queryable = {
  async query<R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
    const client = await connectAndBegin();
    try {
      const result = await client.query<R>(text, params);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  },
};
