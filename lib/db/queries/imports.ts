import { db, type Queryable } from "@/lib/db/pool";
import type { FieldMapping, ValueMapping } from "@/lib/domain/lead-fields";

export type ImportStatus = "uploaded" | "mapped" | "running" | "completed" | "failed" | "cancelled";
export type RowOutcome = "pending" | "inserted" | "updated" | "skipped" | "failed";

export interface ImportDefaults {
  centreId?: string | null;
  classId?: string | null;
  programId?: string | null;
  sourceId?: string | null;
  /** "auto" = rules → round-robin, "unassigned", or a Caller id. */
  assignee?: string;
}

export interface ImportJob {
  id: string;
  createdBy: string;
  createdByName: string;
  fileName: string;
  fileType: "csv" | "xlsx";
  sheetName: string | null;
  status: ImportStatus;
  headers: string[];
  columnMapping: FieldMapping;
  valueMapping: ValueMapping;
  defaults: ImportDefaults;
  duplicateMode: "skip" | "update";
  totalRows: number;
  processedRows: number;
  insertedCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

const JOB_COLS = `j.id, j.created_by AS "createdBy", u.name AS "createdByName", j.file_name AS "fileName",
  j.file_type AS "fileType", j.sheet_name AS "sheetName", j.status, j.headers, j.column_mapping AS "columnMapping",
  j.value_mapping AS "valueMapping", j.defaults, j.duplicate_mode AS "duplicateMode", j.total_rows AS "totalRows",
  j.processed_rows AS "processedRows", j.inserted_count AS "insertedCount", j.updated_count AS "updatedCount",
  j.skipped_count AS "skippedCount", j.failed_count AS "failedCount", j.error, j.started_at AS "startedAt",
  j.finished_at AS "finishedAt", j.created_at AS "createdAt"`;

export async function insertImportJob(
  q: Queryable,
  j: {
    createdBy: string;
    fileName: string;
    fileType: "csv" | "xlsx";
    sheetName: string | null;
    headers: string[];
    columnMapping: FieldMapping;
    defaults: ImportDefaults;
    totalRows: number;
  },
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO import_jobs (created_by, file_name, file_type, sheet_name, headers, column_mapping, defaults, total_rows)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      j.createdBy,
      j.fileName,
      j.fileType,
      j.sheetName,
      JSON.stringify(j.headers),
      JSON.stringify(j.columnMapping),
      JSON.stringify(j.defaults),
      j.totalRows,
    ],
  );
  return rows[0].id;
}

/** Stages the file's rows (500 per statement). */
export async function insertImportRows(
  q: Queryable,
  jobId: string,
  rows: Record<string, string>[],
  rowNumbers: number[],
): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    const slice = rows.slice(i, i + 500);
    await q.query(
      `INSERT INTO import_job_rows (job_id, row_number, raw)
       SELECT $1, n, r FROM unnest($2::int[], $3::jsonb[]) AS t(n, r)`,
      [jobId, rowNumbers.slice(i, i + 500), slice.map((r) => JSON.stringify(r))],
    );
  }
}

export async function getImportJob(id: string, q: Queryable = db): Promise<ImportJob | null> {
  const { rows } = await q.query<ImportJob>(
    `SELECT ${JOB_COLS} FROM import_jobs j JOIN users u ON u.id = j.created_by WHERE j.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function listImportJobs(createdBy: string | null, limit = 50, q: Queryable = db): Promise<ImportJob[]> {
  const { rows } = await q.query<ImportJob>(
    `SELECT ${JOB_COLS} FROM import_jobs j JOIN users u ON u.id = j.created_by
      WHERE ($1::uuid IS NULL OR j.created_by = $1)
      ORDER BY j.created_at DESC LIMIT $2`,
    [createdBy, limit],
  );
  return rows;
}

export async function updateImportConfig(
  q: Queryable,
  id: string,
  c: {
    columnMapping: FieldMapping;
    valueMapping: ValueMapping;
    defaults: ImportDefaults;
    duplicateMode: "skip" | "update";
  },
): Promise<void> {
  await q.query(
    `UPDATE import_jobs SET column_mapping = $2, value_mapping = $3, defaults = $4, duplicate_mode = $5, status = 'mapped'
      WHERE id = $1 AND status IN ('uploaded', 'mapped')`,
    [id, JSON.stringify(c.columnMapping), JSON.stringify(c.valueMapping), JSON.stringify(c.defaults), c.duplicateMode],
  );
}

export async function setImportStatus(
  q: Queryable,
  id: string,
  status: ImportStatus,
  error: string | null = null,
): Promise<void> {
  await q.query(
    `UPDATE import_jobs SET status = $2, error = $3,
            started_at = CASE WHEN $2 = 'running' THEN COALESCE(started_at, now()) ELSE started_at END,
            finished_at = CASE WHEN $2 IN ('completed', 'failed', 'cancelled') THEN now() ELSE finished_at END
      WHERE id = $1`,
    [id, status, error],
  );
}

export interface StagedRow {
  id: string;
  rowNumber: number;
  raw: Record<string, string>;
}

export async function allImportRows(jobId: string, q: Queryable = db): Promise<StagedRow[]> {
  const { rows } = await q.query<StagedRow>(
    `SELECT id, row_number AS "rowNumber", raw FROM import_job_rows WHERE job_id = $1 ORDER BY row_number`,
    [jobId],
  );
  return rows;
}

export async function pendingImportRows(jobId: string, limit: number, q: Queryable): Promise<StagedRow[]> {
  const { rows } = await q.query<StagedRow>(
    `SELECT id, row_number AS "rowNumber", raw FROM import_job_rows
      WHERE job_id = $1 AND outcome = 'pending' ORDER BY row_number LIMIT $2`,
    [jobId, limit],
  );
  return rows;
}

export async function setRowOutcome(
  q: Queryable,
  rowId: string,
  outcome: RowOutcome,
  leadId: string | null,
  error: string | null,
): Promise<void> {
  await q.query(`UPDATE import_job_rows SET outcome = $2, lead_id = $3, error = $4 WHERE id = $1`, [
    rowId,
    outcome,
    leadId,
    error ? error.slice(0, 500) : null,
  ]);
}

/** Recount from the rows themselves, so counters can never drift. */
export async function refreshImportCounts(q: Queryable, jobId: string): Promise<{ pending: number }> {
  const { rows } = await q.query<{ pending: number }>(
    `WITH c AS (
       SELECT count(*) FILTER (WHERE outcome = 'pending')::int AS pending,
              count(*) FILTER (WHERE outcome <> 'pending')::int AS processed,
              count(*) FILTER (WHERE outcome = 'inserted')::int AS inserted,
              count(*) FILTER (WHERE outcome = 'updated')::int AS updated,
              count(*) FILTER (WHERE outcome = 'skipped')::int AS skipped,
              count(*) FILTER (WHERE outcome = 'failed')::int AS failed
         FROM import_job_rows WHERE job_id = $1)
     UPDATE import_jobs j SET processed_rows = c.processed, inserted_count = c.inserted, updated_count = c.updated,
            skipped_count = c.skipped, failed_count = c.failed
       FROM c WHERE j.id = $1
     RETURNING c.pending`,
    [jobId],
  );
  return rows[0] ?? { pending: 0 };
}

export async function problemRows(
  jobId: string,
  q: Queryable = db,
): Promise<{ rowNumber: number; outcome: RowOutcome; error: string | null; raw: Record<string, string> }[]> {
  const { rows } = await q.query(
    `SELECT row_number AS "rowNumber", outcome, error, raw FROM import_job_rows
      WHERE job_id = $1 AND outcome IN ('failed', 'skipped') ORDER BY row_number`,
    [jobId],
  );
  return rows as { rowNumber: number; outcome: RowOutcome; error: string | null; raw: Record<string, string> }[];
}

/** New leads per Caller from this import, for the one summary notification each. */
export async function importAssigneeCounts(jobId: string, q: Queryable): Promise<{ userId: string; n: number }[]> {
  const { rows } = await q.query<{ userId: string; n: number }>(
    `SELECT l.assigned_to AS "userId", count(*)::int AS n
       FROM import_job_rows r JOIN leads l ON l.id = r.lead_id
      WHERE r.job_id = $1 AND r.outcome = 'inserted' AND l.assigned_to IS NOT NULL
      GROUP BY l.assigned_to`,
    [jobId],
  );
  return rows;
}

export async function markImportNotified(q: Queryable, jobId: string): Promise<boolean> {
  const { rowCount } = await q.query(
    `UPDATE import_jobs SET notified_at = now() WHERE id = $1 AND notified_at IS NULL`,
    [jobId],
  );
  return (rowCount ?? 0) > 0;
}
