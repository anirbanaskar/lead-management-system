import { db, type Queryable } from "@/lib/db/pool";
import { TAXONOMIES, type TaxonomyKind, type TaxonomyRow } from "@/lib/taxonomy";

/**
 * Generic CRUD for the settings lists. Table and column names come only from the fixed
 * definitions in lib/taxonomy.ts; values are always parameters.
 */

function selectList(kind: TaxonomyKind): string {
  const def = TAXONOMIES[kind];
  const cols = def.fields.map((f) => `${f.column} AS "${f.key}"`);
  return [
    `id`,
    def.hasCode ? `code` : `NULL::text AS code`,
    `is_active AS "isActive"`,
    `sort_order AS "sortOrder"`,
    ...cols,
  ].join(", ");
}

export async function listTaxonomy(
  kind: TaxonomyKind,
  opts: { includeInactive?: boolean } = {},
  q: Queryable = db,
): Promise<TaxonomyRow[]> {
  const def = TAXONOMIES[kind];
  const { rows } = await q.query<TaxonomyRow>(
    `SELECT ${selectList(kind)} FROM ${def.table}
      WHERE $1 OR is_active
      ORDER BY sort_order, name`,
    [opts.includeInactive ?? false],
  );
  return rows;
}

export async function getTaxonomyRow(kind: TaxonomyKind, id: string, q: Queryable = db): Promise<TaxonomyRow | null> {
  const { rows } = await q.query<TaxonomyRow>(
    `SELECT ${selectList(kind)} FROM ${TAXONOMIES[kind].table} WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function insertTaxonomy(
  q: Queryable,
  kind: TaxonomyKind,
  values: Record<string, unknown>,
  createdBy: string | null,
): Promise<TaxonomyRow> {
  const def = TAXONOMIES[kind];
  const fields = def.fields.filter((f) => values[f.key] !== undefined);
  const params: unknown[] = fields.map((f) => values[f.key]);
  const cols = fields.map((f) => f.column);
  const vals = fields.map((_, i) => `$${i + 1}`);
  if (kind === "call-statuses") {
    cols.push("created_by");
    params.push(createdBy);
    vals.push(`$${params.length}`);
  }
  const { rows } = await q.query<TaxonomyRow>(
    `INSERT INTO ${def.table} (${cols.join(", ")}, sort_order)
     VALUES (${vals.join(", ")}, (SELECT COALESCE(max(sort_order), 0) + 10 FROM ${def.table}))
     RETURNING ${selectList(kind)}`,
    params,
  );
  return rows[0];
}

export async function updateTaxonomy(
  q: Queryable,
  kind: TaxonomyKind,
  id: string,
  values: Record<string, unknown>,
): Promise<TaxonomyRow | null> {
  const def = TAXONOMIES[kind];
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const f of def.fields) {
    if (values[f.key] === undefined) continue;
    params.push(values[f.key]);
    sets.push(`${f.column} = $${params.length}`);
  }
  if (values.isActive !== undefined) {
    params.push(values.isActive);
    sets.push(`is_active = $${params.length}`);
  }
  if (sets.length === 0) return getTaxonomyRow(kind, id, q);
  const { rows } = await q.query<TaxonomyRow>(
    `UPDATE ${def.table} SET ${sets.join(", ")} WHERE id = $1 RETURNING ${selectList(kind)}`,
    params,
  );
  return rows[0] ?? null;
}

/** Sets sort_order to match the given id order (10, 20, 30 …). */
export async function reorderTaxonomy(q: Queryable, kind: TaxonomyKind, ids: string[]): Promise<void> {
  await q.query(
    `UPDATE ${TAXONOMIES[kind].table} t SET sort_order = o.ord * 10
       FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, ord)
      WHERE t.id = o.id`,
    [ids],
  );
}

// ---------------------------------------------------------------------------
// Lookups: compact, active-only lists for dropdowns and filters
// ---------------------------------------------------------------------------

export interface Option {
  id: string;
  name: string;
}
export interface StageOption extends Option {
  code: string | null;
  kind: "open" | "won" | "lost";
  color: string;
  sortOrder: number;
}
export interface StatusOption extends Option {
  code: string | null;
  color: string;
  category: string;
  requiresFollowUp: boolean;
  isTerminal: boolean;
  countsAsConnected: boolean;
  mapsToStageId: string | null;
}
export interface CentreOption extends Option {
  city: string | null;
}

export interface Lookups {
  centres: CentreOption[];
  classes: Option[];
  programs: Option[];
  sources: (Option & { code: string | null })[];
  stages: StageOption[];
  statuses: StatusOption[];
}

export async function getLookups(q: Queryable = db): Promise<Lookups> {
  const [centres, classes, programs, sources, stages, statuses] = await Promise.all([
    q.query<CentreOption>(`SELECT id, name, city FROM centres WHERE is_active ORDER BY sort_order, name`),
    q.query<Option>(`SELECT id, name FROM classes WHERE is_active ORDER BY sort_order, name`),
    q.query<Option>(`SELECT id, name FROM programs WHERE is_active ORDER BY sort_order, name`),
    q.query<Option & { code: string | null }>(
      `SELECT id, name, code FROM lead_sources WHERE is_active ORDER BY sort_order, name`,
    ),
    q.query<StageOption>(
      `SELECT id, name, code, kind, color, sort_order AS "sortOrder" FROM pipeline_stages WHERE is_active ORDER BY sort_order`,
    ),
    q.query<StatusOption>(
      `SELECT id, name, code, color, category, requires_follow_up AS "requiresFollowUp", is_terminal AS "isTerminal",
              counts_as_connected AS "countsAsConnected", maps_to_stage_id AS "mapsToStageId"
         FROM call_statuses WHERE is_active ORDER BY sort_order`,
    ),
  ]);
  return {
    centres: centres.rows,
    classes: classes.rows,
    programs: programs.rows,
    sources: sources.rows,
    stages: stages.rows,
    statuses: statuses.rows,
  };
}

export async function getStageByCode(code: string, q: Queryable = db): Promise<StageOption | null> {
  const { rows } = await q.query<StageOption>(
    `SELECT id, name, code, kind, color, sort_order AS "sortOrder" FROM pipeline_stages WHERE code = $1`,
    [code],
  );
  return rows[0] ?? null;
}

export async function getStageById(id: string, q: Queryable = db): Promise<StageOption | null> {
  const { rows } = await q.query<StageOption>(
    `SELECT id, name, code, kind, color, sort_order AS "sortOrder" FROM pipeline_stages WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}
