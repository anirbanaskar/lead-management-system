import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { SessionUser } from "@/lib/auth/session";
import { connectAndBegin, currentProjectId, db } from "@/lib/db/pool";
import { writeAudit } from "@/lib/db/queries/audit";
import {
  acquireLease,
  allocateRows,
  claimOutbox,
  countRows,
  getOutboxCounts,
  getRowMap,
  getSyncState,
  listFailedOutbox,
  makeOutboxDueNow,
  markOutboxDone,
  markOutboxRetry,
  NOW,
  patchSyncState,
  releaseLease,
  releaseOutboxClaims,
  renewLease,
  replaceRowMap,
  requestResync,
  retryFailedOutbox,
  rowsByIds,
  rowsPage,
  unsyncedOutboxIds,
  type OutboxItem,
  type PageCursor,
  type SheetEntity,
  type UpsertTab,
} from "@/lib/db/queries/sheets";
import { withTransaction } from "@/lib/db/tx";
import { conflict } from "@/lib/errors";
import {
  getSheetsClient,
  getSheetsConfig,
  serviceAccountEmail,
  spreadsheetUrl,
  type SheetsClient,
} from "@/lib/integrations/sheets/client";
import { classifySheetsError, isTransientSheetsError, type SheetsFailure } from "@/lib/integrations/sheets/errors";
import {
  CALLS_TAB,
  LEADS_TAB,
  pauseMinutes,
  STAGES_TAB,
  toRow,
  USERS_TAB,
  type TabDef,
} from "@/lib/integrations/sheets/tabs";
import { firstProjectId, oncePerProject } from "@/lib/jobs/projects";
import { logger } from "@/lib/logger";

/**
 * Google Sheets backup: drains `sync_outbox` into the spreadsheet.
 *
 *  - Runs every minute from the in-process scheduler (and POST /api/jobs/sheets-sync).
 *    A lease row in `sync_state` makes sure only one run (in any process) writes at a time.
 *  - Each batch of ≤200 outbox rows becomes ~4 API requests: one batched overwrite of the
 *    changed Leads rows, one for Users, one append to Calls, one to Stage_History.
 *  - Leads/Users rows are re-read from the database when written, so a stale payload can
 *    never overwrite newer data, and many changes to one lead become a single row write.
 *  - Google-side failures (key, sharing, quota, outage) pause the whole sync with growing
 *    waits and cost the rows nothing; a rejected batch is retried 1, 2, 4 … min and marked
 *    failed after 8 attempts.
 *  - Full resync (button, or automatically on first run / when the spreadsheet ID changes)
 *    rewrites every tab from one consistent database snapshot.
 *  If Sheets is down the app is unaffected: only the outbox grows.
 */

const BATCH = 200;
const RUN_BUDGET_MS = 45_000;
const LEASE_SECONDS = 120;
const RESYNC_PAGE: Record<SheetEntity, number> = { lead: 2000, user: 2000, call: 4000, stage_history: 5000 };
/** Google allows ~60 write requests a minute per service account. */
const RESYNC_MIN_GAP_MS = 1100;
const RESYNC_WAITS_S = [10, 30, 60, 120];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SyncRunResult =
  | { status: "not_configured" | "bad_key"; message: string }
  | { status: "paused"; until: Date; message: string }
  | { status: "busy" }
  | { status: "ok"; processed: number; retried: number; resynced: boolean; message?: string }
  | { status: "error"; message: string };

/** A failure that stops the whole run (the spreadsheet can't be reached / written). */
/** A spreadsheet-wide problem (auth, sharing, quota, outage): stop the run, spend no attempts. */
export class GlobalFailure extends Error {
  constructor(readonly failure: SheetsFailure) {
    super(failure.message);
  }
}

/** One sync run per project. Overlapping calls for the same project share it. */
export const runSheetsSync = oncePerProject((opts: { force?: boolean } = {}) => syncOnce(opts));

/** Fire-and-forget (scheduler tick, buttons). */
export function kickSheetsSync(): void {
  runSheetsSync().catch((err) => logger.error("sheets sync crashed", { err }));
}

async function syncOnce(opts: { force?: boolean }): Promise<SyncRunResult> {
  // The spreadsheet in the server file belongs to the first project; other projects get their
  // own sheet in Settings (Milestone 10b).
  if ((await currentProjectId()) !== (await firstProjectId())) {
    return { status: "not_configured", message: "Google Sheets backup isn't set up for this project yet." };
  }
  const cfg = getSheetsConfig();
  if (!cfg.ok) {
    if (cfg.reason === "bad_key") await patchSyncState({ lastError: cfg.message, lastErrorAt: NOW });
    return { status: cfg.reason, message: cfg.message };
  }

  const state = await getSyncState();
  if (!opts.force && state.pausedUntil && state.pausedUntil > new Date()) {
    return { status: "paused", until: state.pausedUntil, message: state.lastError ?? "Paused after an error." };
  }

  const owner = randomUUID();
  if (!(await acquireLease(owner, LEASE_SECONDS))) return { status: "busy" };

  const client = getSheetsClient(cfg);
  const claimed = new Set<string>();
  try {
    await patchSyncState({ lastRunAt: NOW });

    if (state.spreadsheetId !== cfg.spreadsheetId || state.resyncStatus === "queued") {
      await fullResync(client, owner);
      return { status: "ok", processed: 0, retried: 0, resynced: true };
    }

    const created = await client.ensureTabs();
    if (created.length > 0) {
      // A tab was deleted (or renamed) in the spreadsheet: its rows are gone, so rebuild everything.
      logger.warn("sheets tab missing; rebuilding the spreadsheet", { created });
      // Recorded first, so the rebuild still happens if this process stops half-way.
      await patchSyncState({ spreadsheetId: null });
      await fullResync(client, owner);
      return { status: "ok", processed: 0, retried: 0, resynced: true };
    }
    let processed = 0;
    let retried = 0;
    let rowError: string | undefined;
    const started = Date.now();
    while (Date.now() - started < RUN_BUDGET_MS) {
      const items = await claimOutbox(BATCH);
      if (items.length === 0) break;
      for (const i of items) claimed.add(i.id);
      const r = await processBatch(client, items, claimed);
      processed += r.done;
      retried += r.retried;
      rowError = r.error ?? rowError;
      await renewLease(owner, LEASE_SECONDS);
      if (items.length < BATCH) break;
    }

    await patchSyncState({
      lastSuccessAt: NOW,
      consecutiveFailures: 0,
      pausedUntil: null,
      ...(retried === 0 ? { lastError: null, lastErrorAt: null } : { lastError: rowError, lastErrorAt: NOW }),
    });
    if (processed + retried > 0) logger.info("sheets sync", { processed, retried });
    return { status: "ok", processed, retried, resynced: false, message: rowError };
  } catch (err) {
    client.invalidate();
    const f = err instanceof GlobalFailure ? err.failure : classifySheetsError(err, cfg.clientEmail);
    const failures = state.consecutiveFailures + 1;
    const until = new Date(Date.now() + pauseMinutes(failures) * 60_000);
    await releaseOutboxClaims([...claimed], until).catch(() => undefined);
    await patchSyncState({
      lastError: f.message,
      lastErrorAt: NOW,
      consecutiveFailures: failures,
      pausedUntil: until,
    }).catch(() => undefined);
    logger.warn("sheets sync paused", {
      message: f.message,
      status: f.status,
      failures,
      until,
      ...(err instanceof GlobalFailure ? {} : { err }),
    });
    return { status: "error", message: f.message };
  } finally {
    await releaseLease(owner).catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------
// Incremental sync
// ---------------------------------------------------------------------------

/**
 * Writes one claimed batch. Changes are grouped by tab: lead/user ids are de-duplicated and
 * upserted in place, calls/stage history appended. A group Google rejects (400) is retried
 * later on its own; the rest of the batch still completes. Exported for unit tests.
 */
export async function processBatch(
  client: SheetsClient,
  items: OutboxItem[],
  claimed: Set<string>,
): Promise<{ done: number; retried: number; error?: string }> {
  const by = (t: OutboxItem["entityType"]) => items.filter((i) => i.entityType === t);
  let done = 0;
  let retried = 0;
  let error: string | undefined;

  const settle = async (group: OutboxItem[], write: () => Promise<void>) => {
    if (group.length === 0) return;
    const ids = group.map((i) => i.id);
    try {
      await write();
    } catch (err) {
      const f = classifySheetsError(err, client.clientEmail);
      if (f.global) throw new GlobalFailure(f);
      client.invalidate();
      await markOutboxRetry(ids, f.message);
      for (const id of ids) claimed.delete(id);
      retried += ids.length;
      error = f.message;
      logger.warn("sheets batch rejected", { count: ids.length, entity: group[0].entityType, message: f.message });
      return;
    }
    await markOutboxDone(ids);
    for (const id of ids) claimed.delete(id);
    done += ids.length;
  };

  const unique = (g: OutboxItem[]) => [...new Set(g.map((i) => i.entityId))];

  // Notes / assignment rows have no tab of their own (their effect is on the lead row).
  await settle(
    items.filter((i) => i.entityType === "note" || i.entityType === "assignment"),
    async () => undefined,
  );
  await settle(by("lead"), () => upsertRows(client, LEADS_TAB, "lead", unique(by("lead"))));
  await settle(by("user"), () => upsertRows(client, USERS_TAB, "user", unique(by("user"))));
  await settle(by("call"), () => appendRows(client, CALLS_TAB, "call", unique(by("call"))));
  await settle(by("stage_history"), () => appendRows(client, STAGES_TAB, "stage_history", unique(by("stage_history"))));
  return { done, retried, error };
}

/**
 * Overwrite each record's own row. Before writing, the Lead ID cells at those rows are read
 * back; if someone sorted or deleted rows in the sheet, the map is rebuilt from the sheet first,
 * so we never overwrite another lead's row.
 */
async function upsertRows(client: SheetsClient, tab: TabDef, entity: "lead" | "user", ids: string[]) {
  const data = await rowsByIds(entity, ids);
  const present = ids.filter((id) => data.has(id));
  if (present.length === 0) return;
  const title = tab.title as UpsertTab;

  let map = await getRowMap(title, present);
  if (map.size > 0) {
    const seen = await client.readIds(tab, [...map.values()]);
    const moved = [...map].some(([id, row]) => {
      const v = seen.get(row) ?? "";
      return v !== "" && v !== id;
    });
    if (moved) {
      await rebuildRowMap(client, tab);
      map = await getRowMap(title, present);
    }
  }
  const missing = present.filter((id) => !map.has(id));
  if (missing.length) {
    await allocateRows(title, missing);
    map = await getRowMap(title, present);
  }

  await client.ensureRows(tab, Math.max(...map.values()));
  await client.writeRows(
    tab,
    present.map((id) => ({ row: map.get(id)!, values: toRow(tab, data.get(id)!) })),
  );
}

async function rebuildRowMap(client: SheetsClient, tab: TabDef): Promise<void> {
  const col = await client.readIdColumn(tab);
  const map = new Map<string, number>();
  col.forEach((v, i) => {
    if (UUID_RE.test(v) && !map.has(v)) map.set(v, i + 2);
  });
  await withTransaction((tx) => replaceRowMap(tx, tab.title as UpsertTab, map));
  logger.warn("sheets row map rebuilt from the sheet (rows were moved by hand)", { tab: tab.title, rows: map.size });
}

async function appendRows(client: SheetsClient, tab: TabDef, entity: "call" | "stage_history", ids: string[]) {
  const data = await rowsByIds(entity, ids);
  const rows = ids.filter((id) => data.has(id)).map((id) => toRow(tab, data.get(id)!));
  await client.append(tab, rows);
}

// ---------------------------------------------------------------------------
// Full resync
// ---------------------------------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Rebuild every tab from one REPEATABLE READ snapshot. Outbox rows visible in that snapshot are
 * then marked done (the snapshot already contains their effect); anything written during the
 * rebuild stays pending and is synced normally afterwards — nothing is lost or doubled.
 */
async function fullResync(client: SheetsClient, owner: string): Promise<void> {
  await patchSyncState({
    resyncStatus: "running",
    resyncStartedAt: NOW,
    resyncFinishedAt: null,
    resyncError: null,
    resyncProgress: {},
  });
  logger.info("sheets full resync started");

  let lastCall = 0;
  const paced = async <T>(fn: () => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      const gap = lastCall + RESYNC_MIN_GAP_MS - Date.now();
      if (gap > 0) await sleep(gap);
      lastCall = Date.now();
      try {
        return await fn();
      } catch (err) {
        const f = classifySheetsError(err, client.clientEmail);
        if (!isTransientSheetsError(f) || attempt >= RESYNC_WAITS_S.length) throw err;
        logger.warn("sheets resync waiting", { seconds: RESYNC_WAITS_S[attempt], message: f.message });
        await renewLease(owner, LEASE_SECONDS + RESYNC_WAITS_S[attempt]);
        await sleep(RESYNC_WAITS_S[attempt] * 1000);
      }
    }
  };

  let snap: PoolClient | null = null;
  try {
    await paced(() => client.ensureTabs(true));
    snap = await connectAndBegin("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const unsynced = await unsyncedOutboxIds(snap);

    const plan: [TabDef, SheetEntity][] = [
      [LEADS_TAB, "lead"],
      [USERS_TAB, "user"],
      [CALLS_TAB, "call"],
      [STAGES_TAB, "stage_history"],
    ];
    const tabsDone: Record<string, number> = {};
    const maps = new Map<UpsertTab, Map<string, number>>();

    for (const [tab, entity] of plan) {
      const total = await countRows(snap, entity);
      await paced(() => client.clearData(tab));
      await paced(() => client.ensureRows(tab, total + 1));
      const map = new Map<string, number>();
      let row = 2;
      let cursor: PageCursor | null = null;
      for (;;) {
        const page = await rowsPage(snap, entity, cursor, RESYNC_PAGE[entity]);
        if (page.length === 0) break;
        const start = row;
        await paced(() =>
          client.writeBlock(
            tab,
            start,
            page.map((r) => toRow(tab, r)),
          ),
        );
        if (tab.mode === "upsert") page.forEach((r, i) => map.set(String(r.id), start + i));
        row += page.length;
        const last = page[page.length - 1];
        cursor = { k: String(last._k), id: String(last.id) };
        await patchSyncState({ resyncProgress: { tab: tab.title, done: row - 2, total, tabs: tabsDone } });
        await renewLease(owner, LEASE_SECONDS);
        if (page.length < RESYNC_PAGE[entity]) break;
      }
      tabsDone[tab.title] = row - 2;
      if (tab.mode === "upsert") maps.set(tab.title as UpsertTab, map);
    }

    await snap.query("COMMIT");
    snap.release();
    snap = null;

    await withTransaction(async (tx) => {
      for (const [title, map] of maps) await replaceRowMap(tx, title, map);
      for (let i = 0; i < unsynced.length; i += 10_000) await markOutboxDone(unsynced.slice(i, i + 10_000), tx);
      await patchSyncState(
        {
          spreadsheetId: client.spreadsheetId,
          resyncStatus: "done",
          resyncFinishedAt: NOW,
          resyncProgress: { tabs: tabsDone },
          lastSuccessAt: NOW,
          consecutiveFailures: 0,
          pausedUntil: null,
          lastError: null,
          lastErrorAt: null,
        },
        tx,
      );
    });
    logger.info("sheets full resync finished", { ...tabsDone, outboxCovered: unsynced.length });
  } catch (err) {
    if (snap) {
      await snap.query("ROLLBACK").catch(() => undefined);
      snap.release();
    }
    const f = classifySheetsError(err, client.clientEmail);
    // A half-written sheet must be rebuilt: forget the spreadsheet so the next run starts over.
    await patchSyncState({
      spreadsheetId: null,
      resyncStatus: "failed",
      resyncFinishedAt: NOW,
      resyncError: f.message,
    }).catch(() => undefined);
    throw f.global ? new GlobalFailure(f) : err;
  }
}

// ---------------------------------------------------------------------------
// Status page + buttons
// ---------------------------------------------------------------------------

export async function getSyncOverview() {
  const cfg = getSheetsConfig();
  const [state, counts, failed] = await Promise.all([getSyncState(), getOutboxCounts(), listFailedOutbox(20)]);
  return {
    configured: cfg.ok,
    configProblem: cfg.ok ? null : { reason: cfg.reason, message: cfg.message },
    serviceAccountEmail: serviceAccountEmail(),
    spreadsheetUrl: cfg.ok ? spreadsheetUrl(cfg.spreadsheetId) : null,
    state,
    counts,
    failed,
    running: !!(state.lockUntil && state.lockUntil > new Date()),
  };
}
export type SyncOverview = Awaited<ReturnType<typeof getSyncOverview>>;

function assertConfigured() {
  const cfg = getSheetsConfig();
  if (!cfg.ok) throw conflict(cfg.message);
}

/** "Sync now": clear any pause, make waiting rows due, and run (up to ~20 s in the request). */
export async function syncNow(actor: SessionUser): Promise<{ message: string }> {
  assertConfigured();
  await makeOutboxDueNow();
  await patchSyncState({ pausedUntil: null });
  await writeAudit(db, { actorId: actor.id, entityType: "sheets_sync", action: "sync_now" });
  const r = await Promise.race([runSheetsSync({ force: true }), sleep(20_000).then(() => null)]);
  if (!r) return { message: "Still syncing in the background. This page updates by itself." };
  switch (r.status) {
    case "ok":
      if (r.retried > 0) {
        const n = r.retried.toLocaleString("en-IN");
        throw conflict(
          `${r.processed ? `Synced ${r.processed.toLocaleString("en-IN")}, but ` : ""}Google Sheets rejected ${n} change${
            r.retried === 1 ? "" : "s"
          }: ${r.message ?? "unknown error"}. They are retried automatically; after 8 tries they are listed below.`,
        );
      }
      return {
        message: r.resynced
          ? "The spreadsheet was rebuilt."
          : r.processed
            ? `Synced ${r.processed.toLocaleString("en-IN")} change${r.processed === 1 ? "" : "s"}.`
            : "Everything is already in the spreadsheet.",
      };
    case "busy":
      return { message: "A sync is already running. This page updates by itself." };
    case "error":
    case "paused":
    case "bad_key":
    case "not_configured":
      throw conflict(r.message);
  }
}

export async function retryFailed(actor: SessionUser): Promise<{ count: number }> {
  assertConfigured();
  const count = await retryFailedOutbox();
  await patchSyncState({ pausedUntil: null });
  await writeAudit(db, { actorId: actor.id, entityType: "sheets_sync", action: "retry_failed", diff: { count } });
  kickSheetsSync();
  return { count };
}

export async function startFullResync(actor: SessionUser): Promise<{ queued: boolean }> {
  assertConfigured();
  const queued = await requestResync(actor.id);
  if (!queued) throw conflict("A full resync is already running.");
  await writeAudit(db, { actorId: actor.id, entityType: "sheets_sync", action: "full_resync" });
  kickSheetsSync();
  return { queued };
}
