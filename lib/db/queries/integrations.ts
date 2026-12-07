import { db, type Queryable } from "@/lib/db/pool";
import type { FieldMapping, ValueMapping } from "@/lib/domain/lead-fields";

export type Platform = "meta" | "google_ads";

/** A field seen on the platform side: question key, its label and an example answer. */
export interface FormField {
  key: string;
  label?: string | null;
  sample?: string | null;
}

export interface IntegrationForm {
  id: string;
  platform: Platform;
  externalFormId: string;
  formName: string | null;
  metaPageId: string | null;
  pageName: string | null;
  googleKey: string | null;
  defaultCentreId: string | null;
  defaultProgramId: string | null;
  defaultClassId: string | null;
  defaultSourceId: string | null;
  defaultAssigneeId: string | null;
  fieldMapping: FieldMapping;
  valueMapping: ValueMapping;
  fields: FormField[];
  isActive: boolean;
  lastLeadAt: string | null;
  lastTestAt: string | null;
  lastBackfillAt: string | null;
  leadCount: number;
  createdAt: string;
}

const FORM_COLS = `f.id, f.platform, f.external_form_id AS "externalFormId", f.form_name AS "formName",
  f.meta_page_id AS "metaPageId", mp.page_name AS "pageName", f.google_key AS "googleKey",
  f.default_centre_id AS "defaultCentreId", f.default_program_id AS "defaultProgramId",
  f.default_class_id AS "defaultClassId", f.default_source_id AS "defaultSourceId",
  f.default_assignee_id AS "defaultAssigneeId", f.field_mapping AS "fieldMapping", f.value_mapping AS "valueMapping",
  COALESCE(f.sample_payload -> 'fields', '[]'::jsonb) AS fields, f.is_active AS "isActive",
  f.last_lead_at AS "lastLeadAt", f.last_test_at AS "lastTestAt", f.last_backfill_at AS "lastBackfillAt",
  f.lead_count AS "leadCount", f.created_at AS "createdAt"`;
const FORM_FROM = `FROM integration_forms f LEFT JOIN meta_pages mp ON mp.id = f.meta_page_id`;

export async function listForms(platform?: Platform, q: Queryable = db): Promise<IntegrationForm[]> {
  const { rows } = await q.query<IntegrationForm>(
    `SELECT ${FORM_COLS} ${FORM_FROM}
      WHERE ($1::text IS NULL OR f.platform = $1)
      ORDER BY f.is_active DESC, f.last_lead_at DESC NULLS LAST, f.created_at DESC`,
    [platform ?? null],
  );
  return rows;
}

export async function getForm(id: string, q: Queryable = db): Promise<IntegrationForm | null> {
  const { rows } = await q.query<IntegrationForm>(`SELECT ${FORM_COLS} ${FORM_FROM} WHERE f.id = $1`, [id]);
  return rows[0] ?? null;
}

export async function getFormByExternalId(
  platform: Platform,
  externalFormId: string,
  q: Queryable = db,
): Promise<IntegrationForm | null> {
  const { rows } = await q.query<IntegrationForm>(
    `SELECT ${FORM_COLS} ${FORM_FROM} WHERE f.platform = $1 AND f.external_form_id = $2`,
    [platform, externalFormId],
  );
  return rows[0] ?? null;
}

/** Google forms with a key, for the constant-time key check on each webhook call. */
export async function listGoogleKeys(q: Queryable = db): Promise<{ id: string; googleKey: string }[]> {
  const { rows } = await q.query<{ id: string; googleKey: string }>(
    `SELECT id, google_key AS "googleKey" FROM integration_forms WHERE platform = 'google_ads' AND google_key IS NOT NULL`,
  );
  return rows;
}

/**
 * Creates or refreshes a Meta form found on a Page (or in a webhook for a form we hadn't seen).
 * An existing mapping is kept; the suggested one is only used for brand-new forms.
 */
export async function upsertMetaForm(
  q: Queryable,
  f: {
    externalFormId: string;
    formName: string | null;
    metaPageRowId: string | null;
    fields: FormField[];
    suggestedMapping: FieldMapping;
    defaultSourceId: string | null;
    createdBy: string | null;
  },
): Promise<{ id: string; isNew: boolean }> {
  const { rows } = await q.query<{ id: string; isNew: boolean }>(
    `INSERT INTO integration_forms (platform, external_form_id, form_name, meta_page_id, sample_payload, field_mapping,
                                    default_source_id, created_by)
     VALUES ('meta', $1, $2, $3, jsonb_build_object('fields', $4::jsonb), $5, $6, $7)
     ON CONFLICT (platform, external_form_id) DO UPDATE SET
       form_name = COALESCE(EXCLUDED.form_name, integration_forms.form_name),
       meta_page_id = COALESCE(EXCLUDED.meta_page_id, integration_forms.meta_page_id),
       sample_payload = CASE WHEN jsonb_array_length($4::jsonb) > 0
                             THEN jsonb_build_object('fields', $4::jsonb) ELSE integration_forms.sample_payload END,
       field_mapping = CASE WHEN integration_forms.field_mapping = '{}'::jsonb
                            THEN EXCLUDED.field_mapping ELSE integration_forms.field_mapping END
     RETURNING id, (xmax = 0) AS "isNew"`,
    [
      f.externalFormId,
      f.formName,
      f.metaPageRowId,
      JSON.stringify(f.fields),
      JSON.stringify(f.suggestedMapping),
      f.defaultSourceId,
      f.createdBy,
    ],
  );
  return rows[0];
}

export async function createGoogleForm(
  q: Queryable,
  f: {
    formName: string;
    externalFormId: string;
    googleKey: string;
    defaultSourceId: string | null;
    createdBy: string | null;
  },
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO integration_forms (platform, external_form_id, form_name, google_key, default_source_id, created_by)
     VALUES ('google_ads', $1, $2, $3, $4, $5) RETURNING id`,
    [f.externalFormId, f.formName, f.googleKey, f.defaultSourceId, f.createdBy],
  );
  return rows[0].id;
}

/** The first Google delivery tells us the real form id (the admin may not know it in advance). */
export async function bindGoogleFormId(q: Queryable, id: string, externalFormId: string): Promise<void> {
  await q.query(
    `UPDATE integration_forms SET external_form_id = $2
      WHERE id = $1 AND external_form_id LIKE 'pending:%'
        AND NOT EXISTS (SELECT 1 FROM integration_forms WHERE platform = 'google_ads' AND external_form_id = $2)`,
    [id, externalFormId],
  );
}

export interface FormPatch {
  formName?: string;
  defaultCentreId?: string | null;
  defaultProgramId?: string | null;
  defaultClassId?: string | null;
  defaultSourceId?: string | null;
  defaultAssigneeId?: string | null;
  fieldMapping?: FieldMapping;
  valueMapping?: ValueMapping;
  isActive?: boolean;
  googleKey?: string;
}

const PATCH_COLUMNS: Record<keyof FormPatch, string> = {
  formName: "form_name",
  defaultCentreId: "default_centre_id",
  defaultProgramId: "default_program_id",
  defaultClassId: "default_class_id",
  defaultSourceId: "default_source_id",
  defaultAssigneeId: "default_assignee_id",
  fieldMapping: "field_mapping",
  valueMapping: "value_mapping",
  isActive: "is_active",
  googleKey: "google_key",
};

export async function updateForm(q: Queryable, id: string, patch: FormPatch): Promise<void> {
  const params: unknown[] = [id];
  const sets: string[] = [];
  for (const [k, col] of Object.entries(PATCH_COLUMNS) as [keyof FormPatch, string][]) {
    const v = patch[k];
    if (v === undefined) continue;
    params.push(typeof v === "object" && v !== null ? JSON.stringify(v) : v);
    sets.push(`${col} = $${params.length}`);
  }
  if (sets.length === 0) return;
  await q.query(`UPDATE integration_forms SET ${sets.join(", ")} WHERE id = $1`, params);
}

/** New sample fields (from the latest lead); new keys get a suggested mapping, existing choices stay. */
export async function setFormFields(q: Queryable, id: string, fields: FormField[], addMapping: FieldMapping) {
  await q.query(
    `UPDATE integration_forms
        SET sample_payload = jsonb_build_object('fields', $2::jsonb),
            field_mapping = $3::jsonb || field_mapping
      WHERE id = $1`,
    [id, JSON.stringify(fields), JSON.stringify(addMapping)],
  );
}

export async function markBackfill(q: Queryable, id: string): Promise<void> {
  await q.query(`UPDATE integration_forms SET last_backfill_at = now() WHERE id = $1`, [id]);
}

// ---------------------------------------------------------------------------
// Facebook Pages
// ---------------------------------------------------------------------------

export interface MetaPage {
  id: string;
  pageId: string;
  pageName: string | null;
  isSubscribed: boolean;
  isActive: boolean;
  lastVerifiedAt: string | null;
  formCount: number;
}

export async function listMetaPages(q: Queryable = db): Promise<MetaPage[]> {
  const { rows } = await q.query<MetaPage>(
    `SELECT p.id, p.page_id AS "pageId", p.page_name AS "pageName", p.is_subscribed AS "isSubscribed",
            p.is_active AS "isActive", p.last_verified_at AS "lastVerifiedAt",
            (SELECT count(*)::int FROM integration_forms f WHERE f.meta_page_id = p.id) AS "formCount"
       FROM meta_pages p ORDER BY p.is_active DESC, p.page_name`,
  );
  return rows;
}

export interface MetaPageSecret {
  id: string;
  pageId: string;
  pageName: string | null;
  isActive: boolean;
  accessTokenEncrypted: string;
}

const PAGE_SECRET_COLS = `id, page_id AS "pageId", page_name AS "pageName", is_active AS "isActive",
  access_token_encrypted AS "accessTokenEncrypted"`;

export async function getMetaPage(id: string, q: Queryable = db): Promise<MetaPageSecret | null> {
  const { rows } = await q.query<MetaPageSecret>(`SELECT ${PAGE_SECRET_COLS} FROM meta_pages WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function getMetaPageByPageId(pageId: string, q: Queryable = db): Promise<MetaPageSecret | null> {
  const { rows } = await q.query<MetaPageSecret>(`SELECT ${PAGE_SECRET_COLS} FROM meta_pages WHERE page_id = $1`, [
    pageId,
  ]);
  return rows[0] ?? null;
}

export async function upsertMetaPage(
  q: Queryable,
  p: { pageId: string; pageName: string; tokenEncrypted: string; createdBy: string },
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO meta_pages (page_id, page_name, access_token_encrypted, last_verified_at, created_by)
     VALUES ($1, $2, $3, now(), $4)
     ON CONFLICT (page_id) DO UPDATE SET page_name = EXCLUDED.page_name,
       access_token_encrypted = EXCLUDED.access_token_encrypted, last_verified_at = now(), is_active = true
     RETURNING id`,
    [p.pageId, p.pageName, p.tokenEncrypted, p.createdBy],
  );
  return rows[0].id;
}

export async function setPageState(
  q: Queryable,
  id: string,
  s: { isSubscribed?: boolean; isActive?: boolean; verified?: boolean },
): Promise<void> {
  await q.query(
    `UPDATE meta_pages SET is_subscribed = COALESCE($2, is_subscribed), is_active = COALESCE($3, is_active),
            last_verified_at = CASE WHEN $4 THEN now() ELSE last_verified_at END
      WHERE id = $1`,
    [id, s.isSubscribed ?? null, s.isActive ?? null, s.verified ?? false],
  );
}

/** Answers on integration leads that matched no centre/class/program/source, per form (for value mapping). */
export async function unmatchedAnswers(
  q: Queryable = db,
): Promise<{ formId: string; target: "centre" | "class" | "program" | "source"; text: string; count: number }[]> {
  const { rows } = await q.query<{
    formId: string;
    target: "centre" | "class" | "program" | "source";
    text: string;
    count: number;
  }>(
    `SELECT l.integration_form_id AS "formId", split_part(e.key, ' ', 1) AS target, e.value AS text, count(*)::int AS count
       FROM leads l, jsonb_each_text(l.custom_fields) e
      WHERE l.integration_form_id IS NOT NULL
        AND e.key IN ('centre (as entered)', 'class (as entered)', 'program (as entered)', 'source (as entered)')
        AND l.created_at > now() - interval '180 days'
      GROUP BY 1, 2, 3
      ORDER BY count(*) DESC
      LIMIT 500`,
  );
  return rows;
}
