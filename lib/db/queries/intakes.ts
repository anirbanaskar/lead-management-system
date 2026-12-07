import { db, type Queryable } from "@/lib/db/pool";

export type IntakeChannel = "meta" | "google_ads" | "webhook" | "import" | "manual";
export type IntakeOutcome = "pending" | "created" | "reenquiry" | "updated" | "invalid" | "error" | "test" | "skipped";

export interface IntakeRow {
  id: string;
  channel: IntakeChannel;
  externalId: string | null;
  integrationFormId: string | null;
  leadId: string | null;
  outcome: IntakeOutcome;
  isTest: boolean;
  attempts: number;
  payload: Record<string, unknown>;
  receivedAt: Date;
}

const INTAKE_COLS = `id, channel, external_id AS "externalId", integration_form_id AS "integrationFormId",
  lead_id AS "leadId", outcome, is_test AS "isTest", attempts, payload, received_at AS "receivedAt"`;

/**
 * Records one inbound submission. With an external id (Meta leadgen_id, Google lead_id, ...)
 * a repeat delivery returns the existing row (`isNew: false`) instead of a second one, which is
 * what makes webhook retries and backfills safe to run any number of times.
 * Pending rows get a retry time a few minutes out, in case the immediate processing dies.
 */
export async function recordIntake(
  q: Queryable,
  i: {
    channel: IntakeChannel;
    externalId?: string | null;
    integrationFormId?: string | null;
    payload: Record<string, unknown>;
    isTest?: boolean;
    outcome?: IntakeOutcome;
  },
): Promise<IntakeRow & { isNew: boolean }> {
  const outcome = i.outcome ?? "pending";
  const { rows } = await q.query<IntakeRow>(
    `INSERT INTO lead_intakes (channel, external_id, integration_form_id, payload, is_test, outcome, next_attempt_at)
     VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6 = 'pending' THEN now() + interval '3 minutes' END)
     ON CONFLICT (project_id, channel, external_id) WHERE external_id IS NOT NULL DO NOTHING
     RETURNING ${INTAKE_COLS}`,
    [
      i.channel,
      i.externalId ?? null,
      i.integrationFormId ?? null,
      JSON.stringify(i.payload),
      i.isTest ?? false,
      outcome,
    ],
  );
  if (rows[0]) return { ...rows[0], isNew: true };
  const existing = await q.query<IntakeRow>(
    `SELECT ${INTAKE_COLS} FROM lead_intakes WHERE channel = $1 AND external_id = $2`,
    [i.channel, i.externalId],
  );
  return { ...existing.rows[0], isNew: false };
}

export async function getIntake(id: string, q: Queryable = db): Promise<IntakeRow | null> {
  const { rows } = await q.query<IntakeRow>(`SELECT ${INTAKE_COLS} FROM lead_intakes WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function finishIntake(
  q: Queryable,
  id: string,
  r: { outcome: IntakeOutcome; leadId?: string | null; error?: string | null; integrationFormId?: string | null },
): Promise<void> {
  await q.query(
    `UPDATE lead_intakes
        SET outcome = $2, lead_id = COALESCE($3, lead_id), error = $4, processed_at = now(),
            attempts = attempts + 1, next_attempt_at = NULL,
            integration_form_id = COALESCE($5, integration_form_id)
      WHERE id = $1`,
    [id, r.outcome, r.leadId ?? null, r.error ?? null, r.integrationFormId ?? null],
  );
}

/** Failed for a reason that may go away (Graph API down, timeout): retry with back-off, ~8 tries over a day. */
export async function failIntake(q: Queryable, id: string, error: string): Promise<void> {
  await q.query(
    `UPDATE lead_intakes
        SET outcome = 'error', error = left($2, 500), attempts = attempts + 1, processed_at = now(),
            next_attempt_at = CASE WHEN attempts + 1 >= 8 THEN NULL
                                   ELSE now() + make_interval(mins => least(360, 2 * power(3, attempts)::int)) END
      WHERE id = $1`,
    [id, error],
  );
}

/** Intakes due for a retry (claimed for 10 minutes so two schedulers don't both take them). */
export async function claimRetryIntakes(limit = 20, q: Queryable = db): Promise<string[]> {
  const { rows } = await q.query<{ id: string }>(
    `UPDATE lead_intakes SET next_attempt_at = now() + interval '10 minutes'
      WHERE id IN (
        SELECT id FROM lead_intakes
         WHERE outcome IN ('pending', 'error') AND next_attempt_at <= now()
         ORDER BY next_attempt_at
         LIMIT $1
         FOR UPDATE SKIP LOCKED)
      RETURNING id`,
    [limit],
  );
  return rows.map((r) => r.id);
}

/** Manual "retry now" from the integrations page. */
export async function scheduleIntakeRetry(id: string, q: Queryable = db): Promise<boolean> {
  const { rowCount } = await q.query(
    `UPDATE lead_intakes SET next_attempt_at = now(), outcome = 'pending'
      WHERE id = $1 AND outcome IN ('error', 'pending', 'invalid') AND channel NOT IN ('import', 'manual')`,
    [id],
  );
  return (rowCount ?? 0) > 0;
}

export interface IntakeListItem {
  id: string;
  channel: IntakeChannel;
  externalId: string | null;
  outcome: IntakeOutcome;
  isTest: boolean;
  error: string | null;
  attempts: number;
  receivedAt: string;
  leadId: string | null;
  leadName: string | null;
  formName: string | null;
}

export async function listRecentIntakes(
  opts: { channels?: IntakeChannel[]; formId?: string; limit?: number } = {},
  q: Queryable = db,
): Promise<IntakeListItem[]> {
  const { rows } = await q.query<IntakeListItem>(
    `SELECT i.id, i.channel, i.external_id AS "externalId", i.outcome, i.is_test AS "isTest", i.error, i.attempts,
            i.received_at AS "receivedAt", i.lead_id AS "leadId", l.full_name AS "leadName", f.form_name AS "formName"
       FROM lead_intakes i
       LEFT JOIN leads l ON l.id = i.lead_id
       LEFT JOIN integration_forms f ON f.id = i.integration_form_id
      WHERE ($1::text[] IS NULL OR i.channel = ANY($1::text[]))
        AND ($2::uuid IS NULL OR i.integration_form_id = $2)
      ORDER BY i.received_at DESC
      LIMIT $3`,
    [opts.channels ?? null, opts.formId ?? null, opts.limit ?? 50],
  );
  return rows;
}

export async function intakeHealth(q: Queryable = db): Promise<{ failing: number; last24h: number }> {
  const { rows } = await q.query<{ failing: number; last24h: number }>(
    `SELECT count(*) FILTER (WHERE outcome = 'error')::int AS failing,
            count(*) FILTER (WHERE received_at > now() - interval '24 hours' AND channel <> 'import' AND channel <> 'manual')::int AS "last24h"
       FROM lead_intakes WHERE received_at > now() - interval '7 days'`,
  );
  return rows[0];
}

// ---------------------------------------------------------------------------
// Leads written by the intake pipeline
// ---------------------------------------------------------------------------

/** Lead found by phone, locked for the re-enquiry / duplicate update. */
export interface ExistingLeadLock {
  id: string;
  fullName: string;
  assignedTo: string | null;
  ownerActive: boolean | null;
  centreId: string | null;
  programId: string | null;
  sourceId: string;
  isClosed: boolean;
  stageId: string;
  stageKind: "open" | "won" | "lost";
  statusCode: string | null;
}

export async function lockLeadByPhone(tx: Queryable, phone: string): Promise<ExistingLeadLock | null> {
  const { rows } = await tx.query<ExistingLeadLock>(
    `SELECT l.id, l.full_name AS "fullName", l.assigned_to AS "assignedTo", u.is_active AS "ownerActive",
            l.centre_id AS "centreId", l.program_id AS "programId", l.source_id AS "sourceId",
            l.is_closed AS "isClosed", l.current_stage_id AS "stageId", st.kind AS "stageKind", cs.code AS "statusCode"
       FROM leads l
       JOIN pipeline_stages st ON st.id = l.current_stage_id
       LEFT JOIN call_statuses cs ON cs.id = l.last_status_id
       LEFT JOIN users u ON u.id = l.assigned_to
      WHERE l.phone = $1
      FOR UPDATE OF l`,
    [phone],
  );
  return rows[0] ?? null;
}

export interface IntakeLeadRow {
  fullName: string;
  phone: string;
  altPhone: string | null;
  email: string | null;
  city: string | null;
  state: string | null;
  centreId: string | null;
  classId: string | null;
  programId: string | null;
  schoolName: string | null;
  board: string | null;
  medium: string | null;
  marksPercentage: number | null;
  parentName: string | null;
  parentPhone: string | null;
  sourceId: string;
  priority: "hot" | "warm" | "cold";
  integrationFormId: string | null;
  externalLeadId: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  adId: string | null;
  adName: string | null;
  formName: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  landingPage: string | null;
  isTest: boolean;
  customFields: Record<string, unknown>;
  rawPayload: unknown;
}

const INSERT_COLUMNS: [keyof IntakeLeadRow, string][] = [
  ["fullName", "full_name"],
  ["phone", "phone"],
  ["altPhone", "alt_phone"],
  ["email", "email"],
  ["city", "city"],
  ["state", "state"],
  ["centreId", "centre_id"],
  ["classId", "class_id"],
  ["programId", "program_id"],
  ["schoolName", "school_name"],
  ["board", "board"],
  ["medium", "medium"],
  ["marksPercentage", "marks_percentage"],
  ["parentName", "parent_name"],
  ["parentPhone", "parent_phone"],
  ["sourceId", "source_id"],
  ["priority", "priority"],
  ["integrationFormId", "integration_form_id"],
  ["externalLeadId", "external_lead_id"],
  ["campaignId", "campaign_id"],
  ["campaignName", "campaign_name"],
  ["adsetId", "adset_id"],
  ["adsetName", "adset_name"],
  ["adId", "ad_id"],
  ["adName", "ad_name"],
  ["formName", "form_name"],
  ["utmSource", "utm_source"],
  ["utmMedium", "utm_medium"],
  ["utmCampaign", "utm_campaign"],
  ["utmTerm", "utm_term"],
  ["utmContent", "utm_content"],
  ["landingPage", "landing_page"],
  ["isTest", "is_test"],
  ["customFields", "custom_fields"],
  ["rawPayload", "raw_payload"],
];

export async function insertIntakeLead(
  tx: Queryable,
  lead: IntakeLeadRow,
  o: { stageId: string; assignedTo: string | null; createdBy: string | null },
): Promise<string> {
  const values: unknown[] = INSERT_COLUMNS.map(([k]) =>
    k === "customFields" || k === "rawPayload" ? JSON.stringify(lead[k] ?? null) : lead[k],
  );
  const n = values.length;
  values.push(o.stageId, o.assignedTo, o.createdBy);
  const placeholders = INSERT_COLUMNS.map((_, i) => `$${i + 1}`);
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO leads (${INSERT_COLUMNS.map(([, c]) => c).join(", ")}, current_stage_id, assigned_to, assigned_at, created_by)
     VALUES (${placeholders.join(", ")}, $${n + 1}, $${n + 2}, CASE WHEN $${n + 2}::uuid IS NULL THEN NULL ELSE now() END, $${n + 3})
     RETURNING id`,
    values,
  );
  return rows[0].id;
}

/**
 * Re-enquiry on an existing lead: count it, put it back in the Unattended queue and fill only
 * the details the lead is still missing (never overwrite what a Caller already corrected).
 */
export async function applyReenquiry(
  tx: Queryable,
  leadId: string,
  fill: Partial<
    Pick<
      IntakeLeadRow,
      | "email"
      | "city"
      | "state"
      | "centreId"
      | "classId"
      | "programId"
      | "schoolName"
      | "parentName"
      | "parentPhone"
      | "altPhone"
    >
  >,
): Promise<string[]> {
  const cols: Record<keyof typeof fill, string> = {
    email: "email",
    city: "city",
    state: "state",
    centreId: "centre_id",
    classId: "class_id",
    programId: "program_id",
    schoolName: "school_name",
    parentName: "parent_name",
    parentPhone: "parent_phone",
    altPhone: "alt_phone",
  };
  const before = await tx.query<Record<string, unknown>>(
    `SELECT ${Object.entries(cols)
      .map(([k, c]) => `${c} AS "${k}"`)
      .join(", ")} FROM leads WHERE id = $1`,
    [leadId],
  );
  const filled: string[] = [];
  const sets = ["enquiry_count = enquiry_count + 1", "last_enquiry_at = now()", "needs_attention_since = now()"];
  const params: unknown[] = [leadId];
  for (const [k, c] of Object.entries(cols) as [keyof typeof fill, string][]) {
    const v = fill[k];
    if (v === null || v === undefined || v === "") continue;
    if (before.rows[0]?.[k] !== null && before.rows[0]?.[k] !== undefined) continue;
    params.push(v);
    sets.push(`${c} = $${params.length}`);
    filled.push(k);
  }
  await tx.query(`UPDATE leads SET ${sets.join(", ")} WHERE id = $1`, params);
  return filled;
}

export async function touchIntegrationForm(
  tx: Queryable,
  formId: string,
  opts: { test?: boolean } = {},
): Promise<void> {
  await tx.query(
    opts.test
      ? `UPDATE integration_forms SET last_test_at = now() WHERE id = $1`
      : `UPDATE integration_forms SET last_lead_at = now(), lead_count = lead_count + 1 WHERE id = $1`,
    [formId],
  );
}
