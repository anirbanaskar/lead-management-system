import "server-only";
import type { SessionUser } from "@/lib/auth/session";
import { connectScoped, db } from "@/lib/db/pool";
import { withTransaction } from "@/lib/db/tx";
import { writeAudit } from "@/lib/db/queries/audit";
import {
  allImportRows,
  getImportJob,
  importAssigneeCounts,
  insertImportJob,
  insertImportRows,
  markImportNotified,
  pendingImportRows,
  problemRows,
  refreshImportCounts,
  setImportStatus,
  setRowOutcome,
  updateImportConfig,
  type ImportDefaults,
  type ImportJob,
  type StagedRow,
} from "@/lib/db/queries/imports";
import { recordIntake } from "@/lib/db/queries/intakes";
import { insertNotification } from "@/lib/db/queries/notifications";
import { getSetting, setSetting } from "@/lib/db/queries/settings";
import {
  autoDetectMapping,
  normKey,
  REF_TARGETS,
  type FieldMapping,
  type MappingTarget,
  type RefTarget,
  type ValueMapping,
} from "@/lib/domain/lead-fields";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { csvCell, toCsv } from "@/lib/import/csv";
import {
  ImportFileError,
  MAX_IMPORT_BYTES,
  readCsv,
  readSheet,
  readWorkbookSheets,
  sheetSummaries,
  type SheetData,
} from "@/lib/import/read-file";
import { logger } from "@/lib/logger";
import { canManageUser, canUseCentre, assertAssignableCaller, assertCentreAllowed } from "@/lib/services/access";
import { buildLead, getRefLists, ingestTx, type BuiltLead, type RefLists } from "@/lib/services/intake";

export const CHUNK_SIZE = 100;

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

/** Super Admin sees every import; an Admin sees the imports they ran. */
export async function loadJob(actor: SessionUser, id: string): Promise<ImportJob> {
  const job = await getImportJob(id);
  if (!job || (actor.role !== "super_admin" && job.createdBy !== actor.id)) throw notFound("Import not found.");
  return job;
}

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

export type UploadResult = { jobId: string } | { needsSheet: true; sheets: { name: string; rows: number }[] };

export async function createImport(
  actor: SessionUser,
  file: { name: string; bytes: Buffer },
  sheet: string | null,
): Promise<UploadResult> {
  if (file.bytes.length === 0) throw badRequest("The file is empty.");
  if (file.bytes.length > MAX_IMPORT_BYTES) throw badRequest("Files up to 10 MB can be imported. Split larger files.");
  const ext = file.name.toLowerCase().split(".").pop();
  if (ext === "xls")
    throw badRequest("Old .xls files aren't supported. In Excel use Save As → Excel Workbook (.xlsx) or CSV.");
  if (ext !== "csv" && ext !== "xlsx" && ext !== "txt") throw badRequest("Upload a .csv or .xlsx file.");

  let data: SheetData;
  let sheetName: string | null = null;
  try {
    if (ext === "xlsx") {
      const wb = await readWorkbookSheets(file.bytes);
      const sheets = sheetSummaries(wb).filter((s) => s.rows > 0);
      if (sheets.length === 0) throw new ImportFileError("No sheet in this workbook has data.");
      if (!sheet && sheets.length > 1) return { needsSheet: true, sheets };
      sheetName = sheet ?? sheets[0].name;
      data = readSheet(wb, sheetName);
    } else {
      data = readCsv(file.bytes);
    }
  } catch (err) {
    if (err instanceof ImportFileError) throw badRequest(err.message);
    throw err;
  }

  const remembered = (await getSetting("import_last_mapping")) as Record<string, MappingTarget>;
  const columnMapping = autoDetectMapping(
    data.headers.map((key) => ({ key })),
    remembered,
  );
  const refs = await getRefLists();
  const defaults: ImportDefaults = {
    sourceId: refs.sources.find((s) => s.code === "import")?.id ?? null,
    centreId: actor.role !== "super_admin" && actor.centreIds.length === 1 ? actor.centreIds[0] : null,
    assignee: "auto",
  };

  const jobId = await withTransaction(async (client) => {
    const jobId = await insertImportJob(client, {
      createdBy: actor.id,
      fileName: file.name.slice(0, 200),
      fileType: ext === "xlsx" ? "xlsx" : "csv",
      sheetName,
      headers: data.headers,
      columnMapping,
      defaults,
      totalRows: data.rows.length,
    });
    await insertImportRows(client, jobId, data.rows, data.rowNumbers);
    return jobId;
  });
  return { jobId };
}

// ---------------------------------------------------------------------------
// Configure (mapping, defaults, duplicates, value mapping)
// ---------------------------------------------------------------------------

export interface ImportConfig {
  columnMapping: FieldMapping;
  valueMapping: ValueMapping;
  defaults: ImportDefaults;
  duplicateMode: "skip" | "update";
}

export async function configureImport(actor: SessionUser, id: string, c: ImportConfig): Promise<void> {
  const job = await loadJob(actor, id);
  if (job.status !== "uploaded" && job.status !== "mapped") throw conflict("This import has already started.");

  const mapping: FieldMapping = {};
  for (const h of job.headers) mapping[h] = c.columnMapping[h] ?? "";
  const targets = Object.values(mapping);
  if (!targets.includes("phone")) throw badRequest("Choose which column has the phone number.");
  if (!targets.includes("fullName") && !targets.includes("firstName")) {
    throw badRequest("Choose which column has the student's name.");
  }
  const dupes = targets.filter((t, i) => t && t !== "custom" && targets.indexOf(t) !== i);
  if (dupes.length > 0)
    throw badRequest(`Each field can come from one column only (${[...new Set(dupes)].join(", ")}).`);

  if (c.defaults.centreId) assertCentreAllowed(actor, c.defaults.centreId);
  const assignee = c.defaults.assignee ?? "auto";
  if (assignee !== "auto" && assignee !== "unassigned") await assertAssignableCaller(actor, assignee);

  await updateImportConfig(db, id, {
    columnMapping: mapping,
    valueMapping: c.valueMapping,
    defaults: { ...c.defaults, assignee },
    duplicateMode: c.duplicateMode,
  });

  // Remember for next time (keyed by normalized header text).
  const remembered = { ...((await getSetting("import_last_mapping")) as Record<string, string>) };
  for (const [h, t] of Object.entries(mapping)) remembered[normKey(h)] = t;
  const trimmed = Object.fromEntries(Object.entries(remembered).slice(-300));
  await setSetting(db, "import_last_mapping", trimmed, actor.id);
}

// ---------------------------------------------------------------------------
// Row preparation (shared by preview and run)
// ---------------------------------------------------------------------------

interface CallerRef {
  id: string;
  name: string;
  email: string;
  centreIds: string[];
}

interface PrepContext {
  actor: SessionUser;
  job: ImportJob;
  refs: RefLists;
  callers: CallerRef[];
  fallbackSourceId: string;
}

async function loadContext(actor: SessionUser, job: ImportJob): Promise<PrepContext> {
  const refs = await getRefLists();
  const { rows: callers } = await db.query<CallerRef>(
    `SELECT u.id, u.name, u.email,
            COALESCE(array_agg(uc.centre_id::text) FILTER (WHERE uc.centre_id IS NOT NULL), '{}') AS "centreIds"
       FROM users u LEFT JOIN user_centres uc ON uc.user_id = u.id
      WHERE u.role = 'caller' AND u.is_active GROUP BY u.id`,
  );
  const fallback = refs.sources.find((s) => s.code === "import") ?? refs.sources[0];
  if (!fallback) throw badRequest("Add at least one lead source first.");
  return {
    actor,
    job,
    refs,
    callers: callers.filter((c) => canManageUser(actor, { role: "caller", centreIds: c.centreIds })),
    fallbackSourceId: fallback.id,
  };
}

interface Prepared {
  built: BuiltLead;
  error: string | null;
  /** undefined = automatic, null = unassigned, id = Caller */
  assigneeId: string | null | undefined;
  unknownAssignee: string | null;
}

function prepareRow(raw: Record<string, string>, ctx: PrepContext): Prepared {
  const { job } = ctx;
  const built = buildLead(raw, job.columnMapping, {
    refs: ctx.refs,
    valueMapping: job.valueMapping,
    defaults: job.defaults,
    fallbackSourceId: ctx.fallbackSourceId,
    requireName: true,
    rawPayload: null,
  });
  const out: Prepared = { built, error: built.invalid, assigneeId: undefined, unknownAssignee: null };
  if (!built.lead) return out;
  if (!built.lead.centreId) {
    out.error = "No centre: add a Centre column or choose a default centre";
    return out;
  }
  if (!canUseCentre(ctx.actor, built.lead.centreId)) {
    out.error = "That centre isn't one of yours";
    return out;
  }

  const d = job.defaults.assignee ?? "auto";
  out.assigneeId = d === "auto" ? undefined : d === "unassigned" ? null : d;
  if (built.assigneeText) {
    const t = built.assigneeText.toLowerCase();
    const matches = ctx.callers.filter((c) => c.email === t || c.name.toLowerCase() === t);
    if (matches.length !== 1) {
      out.unknownAssignee = built.assigneeText;
      out.error = `Caller "${built.assigneeText}" not found (use their email)`;
      return out;
    }
    if (!matches[0].centreIds.includes(built.lead.centreId)) {
      out.error = `${matches[0].name} isn't a Caller of that centre`;
      return out;
    }
    out.assigneeId = matches[0].id;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

export interface PreviewRow {
  rowNumber: number;
  name: string | null;
  phone: string | null;
  status: "new" | "duplicate" | "duplicate_in_file" | "error";
  message: string | null;
}

export interface ImportPreview {
  total: number;
  ready: number;
  duplicates: number;
  duplicatesInFile: number;
  errors: number;
  /** Values that match nothing in Settings; each must be mapped (or left blank) before importing. */
  unknownValues: { target: RefTarget; text: string; key: string; count: number }[];
  rows: PreviewRow[];
}

export async function previewImport(actor: SessionUser, id: string): Promise<ImportPreview> {
  const job = await loadJob(actor, id);
  const ctx = await loadContext(actor, job);
  const staged = await allImportRows(id);
  const prepared = staged.map((r) => ({ row: r, p: prepareRow(r.raw, ctx) }));

  const phones = [...new Set(prepared.flatMap(({ p }) => (p.built.lead ? [p.built.lead.phone] : [])))];
  const existing = new Set<string>();
  for (let i = 0; i < phones.length; i += 5000) {
    const { rows } = await db.query<{ phone: string }>(`SELECT phone FROM leads WHERE phone = ANY($1::text[])`, [
      phones.slice(i, i + 5000),
    ]);
    rows.forEach((r) => existing.add(r.phone));
  }

  const unknown = new Map<string, { target: RefTarget; text: string; key: string; count: number }>();
  const seen = new Map<string, number>();
  const preview: ImportPreview = {
    total: staged.length,
    ready: 0,
    duplicates: 0,
    duplicatesInFile: 0,
    errors: 0,
    unknownValues: [],
    rows: [],
  };
  const problems: PreviewRow[] = [];
  const okRows: PreviewRow[] = [];

  for (const { row, p } of prepared) {
    for (const target of REF_TARGETS) {
      const text = p.built.unmatched[target];
      if (!text) continue;
      const key = `${target}:${normKey(text)}`;
      const u = unknown.get(key) ?? { target, text, key: normKey(text), count: 0 };
      u.count++;
      unknown.set(key, u);
    }
    const lead = p.built.lead;
    const base = { rowNumber: row.rowNumber, name: lead?.fullName ?? null, phone: lead?.phone ?? null };
    if (p.error || !lead) {
      preview.errors++;
      problems.push({ ...base, status: "error", message: p.error });
      continue;
    }
    const firstRow = seen.get(lead.phone);
    if (firstRow !== undefined) {
      preview.duplicatesInFile++;
      problems.push({ ...base, status: "duplicate_in_file", message: `Same phone as row ${firstRow}` });
      continue;
    }
    seen.set(lead.phone, row.rowNumber);
    if (existing.has(lead.phone)) {
      preview.duplicates++;
      problems.push({
        ...base,
        status: "duplicate",
        message:
          job.duplicateMode === "update" ? "Already a lead — will be updated" : "Already a lead — will be skipped",
      });
      continue;
    }
    preview.ready++;
    if (okRows.length < 20) okRows.push({ ...base, status: "new", message: null });
  }
  preview.unknownValues = [...unknown.values()].sort((a, b) => b.count - a.count).slice(0, 200);
  preview.rows = [...problems.slice(0, 200), ...okRows];
  return preview;
}

// ---------------------------------------------------------------------------
// Run (one chunk per request; the page keeps calling until done)
// ---------------------------------------------------------------------------

const LOCK_NS = 728_331_100;

export interface RunProgress {
  status: ImportJob["status"];
  totalRows: number;
  processedRows: number;
  insertedCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  done: boolean;
}

const progressOf = (j: ImportJob): RunProgress => ({
  status: j.status,
  totalRows: j.totalRows,
  processedRows: j.processedRows,
  insertedCount: j.insertedCount,
  updatedCount: j.updatedCount,
  skippedCount: j.skippedCount,
  failedCount: j.failedCount,
  done: j.status === "completed" || j.status === "cancelled" || j.status === "failed",
});

export async function runImportChunk(
  actor: SessionUser,
  id: string,
  meta: { ip: string | null },
): Promise<RunProgress> {
  let job = await loadJob(actor, id);
  if (job.status === "uploaded") throw badRequest("Finish the column mapping first.");
  if (job.status !== "mapped" && job.status !== "running") return progressOf(job);

  const client = await connectScoped();
  let locked = false;
  try {
    const lock = await client.query<{ ok: boolean }>(`SELECT pg_try_advisory_lock($1, hashtext($2)) AS ok`, [
      LOCK_NS,
      id,
    ]);
    locked = lock.rows[0].ok;
    if (!locked) return { ...progressOf(job), done: false }; // another tab is running it

    job = (await getImportJob(id, client))!;
    if (job.status === "mapped") {
      const preview = await previewImport(actor, id);
      if (preview.unknownValues.length > 0) {
        throw badRequest("Some values don't match your settings. Map them (or choose “leave blank”) first.");
      }
      await setImportStatus(client, id, "running");
      await writeAudit(client, {
        actorId: actor.id,
        entityType: "import_job",
        entityId: id,
        action: "start",
        diff: { fileName: job.fileName, rows: job.totalRows, duplicateMode: job.duplicateMode },
        ip: meta.ip,
      });
      job = (await getImportJob(id, client))!;
    }

    const ctx = await loadContext(actor, job);
    const rows = await pendingImportRows(id, CHUNK_SIZE, client);
    for (const row of rows) await importOneRow(client, ctx, row, meta.ip);

    const { pending } = await refreshImportCounts(client, id);
    if (pending === 0) {
      await setImportStatus(client, id, "completed");
      await notifyAssignees(client, id, job.fileName);
      await writeAudit(client, {
        actorId: actor.id,
        entityType: "import_job",
        entityId: id,
        action: "complete",
        ip: meta.ip,
      });
    }
    return progressOf((await getImportJob(id, client))!);
  } finally {
    if (locked) await client.query(`SELECT pg_advisory_unlock($1, hashtext($2))`, [LOCK_NS, id]).catch(() => {});
    client.release();
  }
}

/** One row = one transaction, so a bad row never undoes the good ones around it. */
async function importOneRow(
  client: Awaited<ReturnType<typeof connectScoped>>,
  ctx: PrepContext,
  row: StagedRow,
  ip: string | null,
) {
  const p = prepareRow(row.raw, ctx);
  if (!p.built.lead || p.error) {
    await setRowOutcome(client, row.id, "failed", null, p.error ?? "Invalid row");
    return;
  }
  try {
    await client.query("BEGIN");
    const intake = await recordIntake(client, {
      channel: "import",
      payload: { jobId: ctx.job.id, rowNumber: row.rowNumber },
    });
    const r = await ingestTx(client, p.built.lead, {
      intakeId: intake.id,
      channel: "import",
      actorId: ctx.actor.id,
      assigneeId: p.assigneeId,
      assignReason: "import",
      duplicate: ctx.job.duplicateMode,
      notify: false,
      remarks: p.built.remarks,
      label: `Import · ${ctx.job.fileName}`,
      ip,
    });
    const outcome = r.outcome === "created" ? "inserted" : r.outcome === "updated" ? "updated" : "skipped";
    await setRowOutcome(client, row.id, outcome, r.leadId, r.outcome === "skipped" ? "Phone already exists" : null);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    const message =
      (err as { code?: string }).code === "23505"
        ? "Duplicate (another lead has this phone or id)"
        : "Could not save this row";
    logger.warn("import row failed", { jobId: ctx.job.id, rowNumber: row.rowNumber, err });
    await setRowOutcome(client, row.id, "failed", null, message);
  }
}

async function notifyAssignees(client: Awaited<ReturnType<typeof connectScoped>>, jobId: string, fileName: string) {
  if (!(await markImportNotified(client, jobId))) return;
  for (const { userId, n } of await importAssigneeCounts(jobId, client)) {
    await insertNotification(client, {
      userId,
      type: "lead_assigned",
      title: `${n} new lead${n === 1 ? "" : "s"} assigned to you`,
      body: `Imported from ${fileName}`,
      url: "/my-day",
      dedupeKey: `import:${jobId}:${userId}`,
    });
  }
}

export async function cancelImport(actor: SessionUser, id: string): Promise<void> {
  const job = await loadJob(actor, id);
  if (job.status === "completed" || job.status === "cancelled") return;
  if (job.status === "running" && job.processedRows > 0) {
    // Leads already created stay (leads are never deleted); the rest are simply not imported.
    await refreshImportCounts(db, id);
  }
  await setImportStatus(db, id, "cancelled");
  await writeAudit(db, { actorId: actor.id, entityType: "import_job", entityId: id, action: "cancel" });
}

/** Skipped + failed rows with the reason, then the original columns: fix and re-upload. */
export async function importErrorsCsv(actor: SessionUser, id: string): Promise<{ fileName: string; csv: string }> {
  const job = await loadJob(actor, id);
  const rows = await problemRows(id);
  const header = ["Row", "Result", "Reason", ...job.headers];
  const body = rows.map((r) => [
    r.rowNumber,
    r.outcome === "failed" ? "Failed" : "Skipped",
    r.error ?? "",
    ...job.headers.map((h) => r.raw[h] ?? ""),
  ]);
  const base = job.fileName.replace(/\.(csv|xlsx|txt)$/i, "");
  return { fileName: `${base}-errors.csv`, csv: toCsv([header, ...body]) };
}

export function assertImporter(actor: SessionUser) {
  if (actor.role !== "super_admin" && actor.role !== "admin") throw forbidden();
}

export { csvCell };
