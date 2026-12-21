import "server-only";
import { db, type Queryable } from "@/lib/db/pool";
import { MAX_ATTEMPTS, type SheetRow } from "@/lib/integrations/sheets/tabs";

/**
 * SQL for the Google Sheets backup: the outbox queue, the lead/user → row map, the sync state
 * row (lease lock, health, full-resync job) and the row data for each tab, already formatted
 * (IST text, names instead of ids). Column aliases match the keys in lib/integrations/sheets/tabs.ts.
 */

// ---------------------------------------------------------------------------
// Sync state + lease lock
// ---------------------------------------------------------------------------

export interface SyncState {
  spreadsheetId: string | null;
  lockOwner: string | null;
  lockUntil: Date | null;
  lastRunAt: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
  consecutiveFailures: number;
  pausedUntil: Date | null;
  resyncStatus: "idle" | "queued" | "running" | "done" | "failed";
  resyncRequestedBy: string | null;
  resyncRequestedByName: string | null;
  resyncRequestedAt: Date | null;
  resyncStartedAt: Date | null;
  resyncFinishedAt: Date | null;
  resyncProgress: ResyncProgress;
  resyncError: string | null;
}

export interface ResyncProgress {
  tab?: string;
  done?: number;
  total?: number;
  tabs?: Record<string, number>;
}

export async function getSyncState(q: Queryable = db): Promise<SyncState> {
  const { rows } = await q.query<SyncState>(
    `SELECT s.spreadsheet_id AS "spreadsheetId", s.lock_owner AS "lockOwner", s.lock_until AS "lockUntil",
            s.last_run_at AS "lastRunAt", s.last_success_at AS "lastSuccessAt", s.last_error AS "lastError",
            s.last_error_at AS "lastErrorAt", s.consecutive_failures AS "consecutiveFailures",
            s.paused_until AS "pausedUntil", s.resync_status AS "resyncStatus",
            s.resync_requested_by AS "resyncRequestedBy", u.name AS "resyncRequestedByName",
            s.resync_requested_at AS "resyncRequestedAt", s.resync_started_at AS "resyncStartedAt",
            s.resync_finished_at AS "resyncFinishedAt", s.resync_progress AS "resyncProgress",
            s.resync_error AS "resyncError"
     FROM sync_state s LEFT JOIN users u ON u.id = s.resync_requested_by
     WHERE s.id = 'sheets'`,
  );
  if (!rows[0]) throw new Error("sync_state row missing; run npm run migrate");
  return rows[0];
}

/** Marker for patchSyncState: use the database clock. */
export const NOW = Symbol("now");

const STATE_COLUMNS = {
  spreadsheetId: "spreadsheet_id",
  lastRunAt: "last_run_at",
  lastSuccessAt: "last_success_at",
  lastError: "last_error",
  lastErrorAt: "last_error_at",
  consecutiveFailures: "consecutive_failures",
  pausedUntil: "paused_until",
  resyncStatus: "resync_status",
  resyncStartedAt: "resync_started_at",
  resyncFinishedAt: "resync_finished_at",
  resyncProgress: "resync_progress",
  resyncError: "resync_error",
} as const;
export type SyncStatePatch = Partial<{ [K in keyof typeof STATE_COLUMNS]: unknown }>;

/** Update some state columns (pass NOW for the database clock). */
export async function patchSyncState(patch: SyncStatePatch, q: Queryable = db): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [k, v] of Object.entries(patch)) {
    const col = STATE_COLUMNS[k as keyof typeof STATE_COLUMNS];
    if (!col) continue;
    if (v === NOW) {
      sets.push(`${col} = now()`);
    } else {
      params.push(col === "resync_progress" ? JSON.stringify(v ?? {}) : v);
      sets.push(`${col} = $${params.length}`);
    }
  }
  if (sets.length) await q.query(`UPDATE sync_state SET ${sets.join(", ")} WHERE id = 'sheets'`, params);
}

/** Take (or extend our own) lease. Returns false if another process holds it. */
export async function acquireLease(owner: string, seconds: number): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE sync_state SET lock_owner = $1, lock_until = now() + make_interval(secs => $2)
     WHERE id = 'sheets' AND (lock_until IS NULL OR lock_until < now() OR lock_owner = $1)`,
    [owner, seconds],
  );
  return rowCount === 1;
}

export async function renewLease(owner: string, seconds: number): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE sync_state SET lock_until = now() + make_interval(secs => $2) WHERE id = 'sheets' AND lock_owner = $1`,
    [owner, seconds],
  );
  return rowCount === 1;
}

export async function releaseLease(owner: string): Promise<void> {
  await db.query(`UPDATE sync_state SET lock_owner = NULL, lock_until = NULL WHERE id = 'sheets' AND lock_owner = $1`, [
    owner,
  ]);
}

/** Queue a full rebuild (no-op while one is running). */
export async function requestResync(userId: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE sync_state SET resync_status = 'queued', resync_requested_by = $1, resync_requested_at = now(),
            resync_error = NULL, resync_progress = '{}'::jsonb, paused_until = NULL
     WHERE id = 'sheets' AND resync_status <> 'running'`,
    [userId],
  );
  return rowCount === 1;
}

// ---------------------------------------------------------------------------
// Outbox
// ---------------------------------------------------------------------------

export interface OutboxItem {
  id: string;
  seq: number;
  entityType: "lead" | "call" | "stage_history" | "note" | "assignment" | "user";
  entityId: string;
  attempts: number;
}

/**
 * Claim up to `limit` due rows (oldest first). SKIP LOCKED + a 10-minute lease on
 * next_attempt_at, so a crashed run's rows come back by themselves.
 */
export async function claimOutbox(limit: number): Promise<OutboxItem[]> {
  const { rows } = await db.query<OutboxItem>(
    `UPDATE sync_outbox o
     SET attempts = o.attempts + 1, next_attempt_at = now() + interval '10 minutes'
     FROM (SELECT id FROM sync_outbox
           WHERE status = 'pending' AND next_attempt_at <= now()
           ORDER BY seq LIMIT $1
           FOR UPDATE SKIP LOCKED) c
     WHERE o.id = c.id
     RETURNING o.id, o.seq::float8 AS seq, o.entity_type AS "entityType", o.entity_id AS "entityId", o.attempts`,
    [limit],
  );
  return rows.sort((a, b) => a.seq - b.seq);
}

export async function markOutboxDone(ids: string[], q: Queryable = db): Promise<void> {
  if (ids.length === 0) return;
  await q.query(
    `UPDATE sync_outbox SET status = 'done', processed_at = now(), last_error = NULL WHERE id = ANY($1::uuid[])`,
    [ids],
  );
}

/** A batch was rejected: retry with backoff (1, 2, 4 … min), failed after MAX_ATTEMPTS. */
export async function markOutboxRetry(ids: string[], error: string): Promise<void> {
  if (ids.length === 0) return;
  await db.query(
    `UPDATE sync_outbox
     SET last_error = $2,
         status = CASE WHEN attempts >= $3 THEN 'failed' ELSE 'pending' END,
         next_attempt_at = now() + make_interval(mins => LEAST(power(2, GREATEST(attempts - 1, 0)), 120)::int)
     WHERE id = ANY($1::uuid[])`,
    [ids, error.slice(0, 1000), MAX_ATTEMPTS],
  );
}

/** Google itself was unavailable: give the rows back without counting the attempt. */
export async function releaseOutboxClaims(ids: string[], retryAt: Date): Promise<void> {
  if (ids.length === 0) return;
  await db.query(
    `UPDATE sync_outbox SET attempts = GREATEST(attempts - 1, 0), next_attempt_at = $2
     WHERE id = ANY($1::uuid[]) AND status = 'pending'`,
    [ids, retryAt],
  );
}

export async function retryFailedOutbox(): Promise<number> {
  const { rowCount } = await db.query(
    `UPDATE sync_outbox SET status = 'pending', attempts = 0, next_attempt_at = now() WHERE status = 'failed'`,
  );
  return rowCount ?? 0;
}

/** "Sync now": everything waiting for a retry becomes due. */
export async function makeOutboxDueNow(): Promise<void> {
  await db.query(`UPDATE sync_outbox SET next_attempt_at = now() WHERE status = 'pending' AND next_attempt_at > now()`);
}

export async function purgeDoneOutbox(days = 30): Promise<number> {
  const { rowCount } = await db.query(
    `DELETE FROM sync_outbox WHERE status = 'done' AND processed_at < now() - make_interval(days => $1)`,
    [days],
  );
  return rowCount ?? 0;
}

export interface OutboxCounts {
  pending: number;
  pendingDue: number;
  failed: number;
  doneLast24h: number;
  oldestPendingAt: Date | null;
}

export async function getOutboxCounts(): Promise<OutboxCounts> {
  const { rows } = await db.query<OutboxCounts>(
    `SELECT count(*) FILTER (WHERE status = 'pending')::int AS pending,
            count(*) FILTER (WHERE status = 'pending' AND next_attempt_at <= now())::int AS "pendingDue",
            count(*) FILTER (WHERE status = 'failed')::int AS failed,
            count(*) FILTER (WHERE status = 'done' AND processed_at > now() - interval '24 hours')::int AS "doneLast24h",
            min(created_at) FILTER (WHERE status = 'pending') AS "oldestPendingAt"
     FROM sync_outbox`,
  );
  return rows[0];
}

export interface FailedOutboxRow {
  id: string;
  entityType: string;
  entityId: string;
  leadId: string | null;
  label: string | null;
  attempts: number;
  lastError: string | null;
  updatedAt: Date;
}

export async function listFailedOutbox(limit = 20): Promise<FailedOutboxRow[]> {
  const { rows } = await db.query<FailedOutboxRow>(
    `SELECT o.id, o.entity_type AS "entityType", o.entity_id AS "entityId",
            COALESCE(l.id, c.lead_id, h.lead_id) AS "leadId",
            COALESCE(l.full_name, lc.full_name, lh.full_name, u.name) AS label,
            o.attempts, o.last_error AS "lastError", o.updated_at AS "updatedAt"
     FROM sync_outbox o
     LEFT JOIN leads l ON o.entity_type = 'lead' AND l.id = o.entity_id
     LEFT JOIN calls c ON o.entity_type = 'call' AND c.id = o.entity_id
     LEFT JOIN leads lc ON lc.id = c.lead_id
     LEFT JOIN stage_history h ON o.entity_type = 'stage_history' AND h.id = o.entity_id
     LEFT JOIN leads lh ON lh.id = h.lead_id
     LEFT JOIN users u ON o.entity_type = 'user' AND u.id = o.entity_id
     WHERE o.status = 'failed'
     ORDER BY o.updated_at DESC
     LIMIT $1`,
    [limit],
  );
  return rows;
}

/** Ids of every row not yet synced, as seen by `q` (the resync snapshot). */
export async function unsyncedOutboxIds(q: Queryable): Promise<string[]> {
  const { rows } = await q.query<{ id: string }>(`SELECT id FROM sync_outbox WHERE status <> 'done'`);
  return rows.map((r) => r.id);
}

// ---------------------------------------------------------------------------
// Row map (Leads / Users tabs)
// ---------------------------------------------------------------------------

export type UpsertTab = "Leads" | "Users";

export async function getRowMap(tab: UpsertTab, ids: string[]): Promise<Map<string, number>> {
  const { rows } = await db.query<{ entityId: string; rowNumber: number }>(
    `SELECT entity_id AS "entityId", row_number AS "rowNumber"
     FROM sheet_row_map WHERE sheet_tab = $1 AND entity_id = ANY($2::uuid[])`,
    [tab, ids],
  );
  return new Map(rows.map((r) => [r.entityId, r.rowNumber]));
}

/** Give each id the next free row (after the highest one used). Only one sync runs at a time. */
export async function allocateRows(tab: UpsertTab, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.query(
    `INSERT INTO sheet_row_map (sheet_tab, entity_id, row_number)
     SELECT $1, t.id, COALESCE((SELECT max(row_number) FROM sheet_row_map WHERE sheet_tab = $1), 1) + t.ord::int
     FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id, ord)
     ON CONFLICT (project_id, sheet_tab, entity_id) DO NOTHING`,
    [tab, ids],
  );
}

/** Replace the whole map for a tab (after reading the sheet back, or after a full resync). */
export async function replaceRowMap(q: Queryable, tab: UpsertTab, entries: Map<string, number>): Promise<void> {
  const table = tab === "Leads" ? "leads" : "users";
  await q.query(`DELETE FROM sheet_row_map WHERE sheet_tab = $1`, [tab]);
  const ids = [...entries.keys()];
  const nums = [...entries.values()];
  for (let i = 0; i < ids.length; i += 10_000) {
    await q.query(
      `INSERT INTO sheet_row_map (sheet_tab, entity_id, row_number)
       SELECT $1, t.id, t.n FROM unnest($2::uuid[], $3::int[]) AS t(id, n)
       JOIN ${table} e ON e.id = t.id
       WHERE t.n >= 2`,
      [tab, ids.slice(i, i + 10_000), nums.slice(i, i + 10_000)],
    );
  }
}

// ---------------------------------------------------------------------------
// Tab rows
// ---------------------------------------------------------------------------

export type SheetEntity = "lead" | "call" | "stage_history" | "user";

const ist = (col: string) => `to_char(${col} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI')`;
const iso = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/** Base SELECT per entity; `key` + `id` give a stable order for paging (`_k` is the key as text). */
const SOURCES: Record<SheetEntity, { from: string; key: string; id: string }> = {
  lead: {
    key: "l.created_at",
    id: "l.id",
    from: `SELECT l.id, l.full_name, l.phone, l.alt_phone, l.email, l.city, l.state,
             ce.name AS centre, cl.name AS class, pr.name AS program,
             l.school_name, l.board, l.medium, l.marks_percentage::float8 AS marks_percentage,
             l.parent_name, l.parent_phone, so.name AS source, l.form_name, l.campaign_name,
             l.adset_name, l.ad_name, l.utm_source, l.utm_medium, l.utm_campaign,
             st.name AS stage, ${ist("l.stage_changed_at")} AS stage_changed_ist,
             COALESCE(ow.name, 'Unassigned') AS owner, cs.name AS last_status, l.last_remarks,
             ${ist("l.next_follow_up_at")} AS next_follow_up_ist, initcap(l.priority) AS priority,
             CASE WHEN l.is_closed THEN 'Closed' ELSE 'Open' END AS open_closed,
             l.total_calls, l.connected_calls,
             ${ist("l.first_called_at")} AS first_called_ist, ${ist("l.last_called_at")} AS last_called_ist,
             l.enquiry_count, ${ist("l.last_enquiry_at")} AS last_enquiry_ist,
             to_char(l.admission_date, 'YYYY-MM-DD') AS admission_date, l.fee_amount::float8 AS fee_amount,
             CASE WHEN l.is_test THEN 'Yes' ELSE '' END AS is_test,
             ${ist("l.created_at")} AS created_ist, ${ist("l.updated_at")} AS updated_ist,
             ${iso("l.created_at")} AS created_iso, ${iso("l.updated_at")} AS updated_iso,
             ${iso("l.next_follow_up_at")} AS next_follow_up_iso,
             l.utm_term, l.utm_content, l.landing_page,
             l.created_at::text AS _k
           FROM leads l
           LEFT JOIN centres ce ON ce.id = l.centre_id
           LEFT JOIN classes cl ON cl.id = l.class_id
           LEFT JOIN programs pr ON pr.id = l.program_id
           LEFT JOIN lead_sources so ON so.id = l.source_id
           LEFT JOIN pipeline_stages st ON st.id = l.current_stage_id
           LEFT JOIN users ow ON ow.id = l.assigned_to
           LEFT JOIN call_statuses cs ON cs.id = l.last_status_id`,
  },
  call: {
    key: "c.called_at",
    id: "c.id",
    from: `SELECT c.id, ${ist("c.called_at")} AS called_ist, c.lead_id, l.full_name AS lead_name, l.phone,
             ce.name AS centre, u.name AS counsellor, cs.name AS status,
             initcap(replace(cs.category, '_', ' ')) AS category,
             CASE WHEN c.is_connected THEN 'Yes' ELSE 'No' END AS connected,
             c.duration_seconds,
             CASE WHEN c.duration_seconds IS NULL THEN '' WHEN c.duration_is_approximate THEN 'Yes' ELSE 'No' END
               AS duration_approx,
             c.remarks, sb.name AS stage_before, sa.name AS stage_after,
             ${ist("c.next_follow_up_at")} AS next_follow_up_ist, ${ist("c.logged_at")} AS logged_ist,
             CASE c.source_of_log WHEN 'manual' THEN 'App' ELSE 'Phone call log' END AS source_of_log,
             ${iso("c.called_at")} AS called_iso,
             c.called_at::text AS _k
           FROM calls c
           JOIN leads l ON l.id = c.lead_id
           LEFT JOIN centres ce ON ce.id = l.centre_id
           LEFT JOIN users u ON u.id = c.counsellor_id
           LEFT JOIN call_statuses cs ON cs.id = c.status_id
           LEFT JOIN pipeline_stages sb ON sb.id = c.stage_before
           LEFT JOIN pipeline_stages sa ON sa.id = c.stage_after`,
  },
  stage_history: {
    key: "h.changed_at",
    id: "h.id",
    from: `SELECT h.id, ${ist("h.changed_at")} AS changed_ist, h.lead_id, l.full_name AS lead_name,
             fs.name AS from_stage, ts.name AS to_stage, initcap(h.reason) AS reason,
             COALESCE(u.name, 'System') AS changed_by, h.call_id,
             ${iso("h.changed_at")} AS changed_iso,
             h.changed_at::text AS _k
           FROM stage_history h
           JOIN leads l ON l.id = h.lead_id
           LEFT JOIN pipeline_stages fs ON fs.id = h.from_stage_id
           LEFT JOIN pipeline_stages ts ON ts.id = h.to_stage_id
           LEFT JOIN users u ON u.id = h.changed_by`,
  },
  user: {
    key: "u.created_at",
    id: "u.id",
    from: `SELECT u.id, u.name, u.email, u.phone,
             CASE u.role WHEN 'super_admin' THEN 'Super Admin' WHEN 'admin' THEN 'Admin' ELSE 'Caller' END AS role,
             (SELECT string_agg(ce.name, ', ' ORDER BY ce.name)
              FROM user_centres uc JOIN centres ce ON ce.id = uc.centre_id WHERE uc.user_id = u.id) AS centres,
             CASE WHEN u.is_active THEN 'Yes' ELSE 'No' END AS active,
             ${ist("u.last_login_at")} AS last_login_ist, ${ist("u.created_at")} AS created_ist,
             ${iso("u.updated_at")} AS updated_iso,
             u.created_at::text AS _k
           FROM users u`,
  },
};

export async function rowsByIds(entity: SheetEntity, ids: string[], q: Queryable = db): Promise<Map<string, SheetRow>> {
  if (ids.length === 0) return new Map();
  const s = SOURCES[entity];
  const { rows } = await q.query<SheetRow & { id: string }>(`${s.from} WHERE ${s.id} = ANY($1::uuid[])`, [ids]);
  return new Map(rows.map((r) => [r.id, r]));
}

export interface PageCursor {
  k: string;
  id: string;
}

/** Next page in a stable order (keyset), for the full resync. */
export async function rowsPage(
  q: Queryable,
  entity: SheetEntity,
  after: PageCursor | null,
  limit: number,
): Promise<SheetRow[]> {
  const s = SOURCES[entity];
  const where = after ? `WHERE (${s.key}, ${s.id}) > ($1::timestamptz, $2::uuid)` : "";
  const params = after ? [after.k, after.id, limit] : [limit];
  const { rows } = await q.query<SheetRow>(
    `${s.from} ${where} ORDER BY ${s.key}, ${s.id} LIMIT $${params.length}`,
    params,
  );
  return rows;
}

export async function countRows(q: Queryable, entity: SheetEntity): Promise<number> {
  const table = { lead: "leads", call: "calls", stage_history: "stage_history", user: "users" }[entity];
  const { rows } = await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0].n;
}
