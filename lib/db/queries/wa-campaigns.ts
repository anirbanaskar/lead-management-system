import type { SessionUser } from "@/lib/auth/session";
import { db, type Queryable } from "@/lib/db/pool";
import { SqlParams } from "@/lib/db/sql";
import { ownerVisibleSql } from "@/lib/db/queries/whatsapp";
import type { CampaignMapping, DesignLayer, WaButton } from "@/lib/domain/wa-templates";

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

export interface WaImageMeta {
  id: string;
  fileName: string;
  mime: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export async function insertImage(
  q: Queryable,
  i: { fileName: string; mime: string; width: number; height: number; bytes: Buffer; uploadedBy: string },
): Promise<WaImageMeta> {
  const { rows } = await q.query<WaImageMeta>(
    `INSERT INTO wa_images (file_name, mime, width, height, size_bytes, bytes, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, file_name AS "fileName", mime, width, height, size_bytes AS "sizeBytes"`,
    [i.fileName, i.mime, i.width, i.height, i.bytes.length, i.bytes, i.uploadedBy],
  );
  return rows[0];
}

export async function getImage(id: string, q: Queryable = db): Promise<(WaImageMeta & { bytes: Buffer }) | null> {
  const { rows } = await q.query<WaImageMeta & { bytes: Buffer }>(
    `SELECT id, file_name AS "fileName", mime, width, height, size_bytes AS "sizeBytes", bytes FROM wa_images WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Designs
// ---------------------------------------------------------------------------

export interface WaDesignRow {
  id: string;
  name: string;
  baseImageId: string;
  width: number;
  height: number;
  layers: DesignLayer[];
  createdByName: string;
  archivedAt: Date | null;
  updatedAt: Date;
}

const DESIGN_SELECT = `
  SELECT d.id, d.name, d.base_image_id AS "baseImageId", i.width, i.height, d.layers,
         u.name AS "createdByName", d.archived_at AS "archivedAt", d.updated_at AS "updatedAt"
    FROM wa_image_designs d JOIN wa_images i ON i.id = d.base_image_id JOIN users u ON u.id = d.created_by`;

export async function listDesigns(q: Queryable = db): Promise<WaDesignRow[]> {
  const { rows } = await q.query<WaDesignRow>(
    `${DESIGN_SELECT} WHERE d.archived_at IS NULL ORDER BY d.updated_at DESC`,
  );
  return rows;
}

export async function getDesign(id: string, q: Queryable = db): Promise<WaDesignRow | null> {
  const { rows } = await q.query<WaDesignRow>(`${DESIGN_SELECT} WHERE d.id = $1`, [id]);
  return rows[0] ?? null;
}

export async function insertDesign(
  q: Queryable,
  d: { name: string; baseImageId: string; layers: DesignLayer[]; createdBy: string },
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO wa_image_designs (name, base_image_id, layers, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
    [d.name, d.baseImageId, JSON.stringify(d.layers), d.createdBy],
  );
  return rows[0].id;
}

export async function updateDesign(
  q: Queryable,
  id: string,
  p: { name?: string; baseImageId?: string; layers?: DesignLayer[]; archived?: boolean },
): Promise<void> {
  const sp = new SqlParams();
  const sets: string[] = [];
  if (p.name !== undefined) sets.push(`name = ${sp.add(p.name)}`);
  if (p.baseImageId !== undefined) sets.push(`base_image_id = ${sp.add(p.baseImageId)}`);
  if (p.layers !== undefined) sets.push(`layers = ${sp.add(JSON.stringify(p.layers))}`);
  if (p.archived !== undefined) sets.push(`archived_at = ${p.archived ? "now()" : "NULL"}`);
  if (sets.length) await q.query(`UPDATE wa_image_designs SET ${sets.join(", ")} WHERE id = ${sp.add(id)}`, sp.values);
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export type TemplateStatus = "draft" | "pending" | "approved" | "rejected" | "paused" | "disabled";

export interface WaTemplateRow {
  id: string;
  name: string;
  language: string;
  category: "MARKETING" | "UTILITY";
  headerType: "none" | "text" | "image";
  headerText: string | null;
  headerImageMode: "static" | "dynamic" | null;
  headerImageId: string | null;
  designId: string | null;
  designName: string | null;
  body: string;
  footer: string | null;
  buttons: WaButton[];
  examples: { body: string[]; header?: string; url?: string };
  metaTemplateId: string | null;
  status: TemplateStatus;
  rejectionReason: string | null;
  imported: boolean;
  createdByName: string | null;
  submittedAt: Date | null;
  statusAt: Date | null;
  archivedAt: Date | null;
  updatedAt: Date;
}

const TEMPLATE_SELECT = `
  SELECT t.id, t.name, t.language, t.category, t.header_type AS "headerType", t.header_text AS "headerText",
         t.header_image_mode AS "headerImageMode", t.header_image_id AS "headerImageId", t.design_id AS "designId",
         d.name AS "designName", t.body, t.footer, t.buttons, t.examples, t.meta_template_id AS "metaTemplateId",
         t.status, t.rejection_reason AS "rejectionReason", t.imported, u.name AS "createdByName",
         t.submitted_at AS "submittedAt", t.status_at AS "statusAt", t.archived_at AS "archivedAt", t.updated_at AS "updatedAt"
    FROM wa_templates t
    LEFT JOIN wa_image_designs d ON d.id = t.design_id
    LEFT JOIN users u ON u.id = t.created_by`;

export async function listTemplates(
  opts: { approvedOnly?: boolean; archived?: boolean } = {},
  q: Queryable = db,
): Promise<WaTemplateRow[]> {
  const where = [opts.archived ? "t.archived_at IS NOT NULL" : "t.archived_at IS NULL"];
  if (opts.approvedOnly) where.push(`t.status = 'approved'`);
  const { rows } = await q.query<WaTemplateRow>(
    `${TEMPLATE_SELECT} WHERE ${where.join(" AND ")} ORDER BY t.updated_at DESC LIMIT 500`,
  );
  return rows;
}

export async function getTemplate(id: string, q: Queryable = db): Promise<WaTemplateRow | null> {
  const { rows } = await q.query<WaTemplateRow>(`${TEMPLATE_SELECT} WHERE t.id = $1`, [id]);
  return rows[0] ?? null;
}

export interface TemplateWrite {
  name: string;
  language: string;
  category: "MARKETING" | "UTILITY";
  headerType: "none" | "text" | "image";
  headerText: string | null;
  headerImageMode: "static" | "dynamic" | null;
  headerImageId: string | null;
  designId: string | null;
  body: string;
  footer: string | null;
  buttons: WaButton[];
  examples: { body: string[]; header?: string; url?: string };
}

const TPL_COLS: [keyof TemplateWrite, string][] = [
  ["name", "name"],
  ["language", "language"],
  ["category", "category"],
  ["headerType", "header_type"],
  ["headerText", "header_text"],
  ["headerImageMode", "header_image_mode"],
  ["headerImageId", "header_image_id"],
  ["designId", "design_id"],
  ["body", "body"],
  ["footer", "footer"],
  ["buttons", "buttons"],
  ["examples", "examples"],
];
const tplValue = (k: keyof TemplateWrite, v: unknown) => (k === "buttons" || k === "examples" ? JSON.stringify(v) : v);

export async function insertTemplate(q: Queryable, t: TemplateWrite, createdBy: string): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO wa_templates (${TPL_COLS.map(([, c]) => c).join(", ")}, created_by)
     VALUES (${TPL_COLS.map((_, i) => `$${i + 1}`).join(", ")}, $${TPL_COLS.length + 1}) RETURNING id`,
    [...TPL_COLS.map(([k]) => tplValue(k, t[k])), createdBy],
  );
  return rows[0].id;
}

export async function updateTemplate(
  q: Queryable,
  id: string,
  p: Partial<TemplateWrite> & {
    status?: TemplateStatus;
    metaTemplateId?: string | null;
    rejectionReason?: string | null;
    submitted?: boolean;
    archived?: boolean;
  },
): Promise<void> {
  const sp = new SqlParams();
  const sets: string[] = [];
  for (const [k, c] of TPL_COLS) if (p[k] !== undefined) sets.push(`${c} = ${sp.add(tplValue(k, p[k]))}`);
  if (p.status !== undefined) sets.push(`status = ${sp.add(p.status)}`, `status_at = now()`);
  if (p.metaTemplateId !== undefined) sets.push(`meta_template_id = ${sp.add(p.metaTemplateId)}`);
  if (p.rejectionReason !== undefined) sets.push(`rejection_reason = ${sp.add(p.rejectionReason)}`);
  if (p.submitted) sets.push(`submitted_at = now()`);
  if (p.archived !== undefined) sets.push(`archived_at = ${p.archived ? "now()" : "NULL"}`);
  if (sets.length) await q.query(`UPDATE wa_templates SET ${sets.join(", ")} WHERE id = ${sp.add(id)}`, sp.values);
}

/** From a Meta sync: update ours by Meta id (or name + language), or add it as imported. */
export async function upsertSyncedTemplate(
  q: Queryable,
  t: {
    metaTemplateId: string;
    name: string;
    language: string;
    category: "MARKETING" | "UTILITY";
    status: TemplateStatus;
    rejectionReason: string | null;
    headerType: "none" | "text" | "image";
    headerText: string | null;
    body: string;
    footer: string | null;
    buttons: WaButton[];
  },
): Promise<"added" | "updated"> {
  const { rows } = await q.query<{ id: string }>(
    `UPDATE wa_templates SET meta_template_id = $1,
            status = $2, status_at = CASE WHEN status <> $2 THEN now() ELSE status_at END,
            rejection_reason = $3, category = $4
      WHERE meta_template_id = $1 OR (meta_template_id IS NULL AND name = $5 AND language = $6)
      RETURNING id`,
    [t.metaTemplateId, t.status, t.rejectionReason, t.category, t.name, t.language],
  );
  if (rows.length) return "updated";
  await q.query(
    `INSERT INTO wa_templates (name, language, category, header_type, header_text, body, footer, buttons,
                               meta_template_id, status, rejection_reason, imported, status_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, now())
     ON CONFLICT (project_id, name, language) DO NOTHING`,
    [
      t.name,
      t.language,
      t.category,
      t.headerType,
      t.headerText,
      t.body,
      t.footer,
      JSON.stringify(t.buttons),
      t.metaTemplateId,
      t.status,
      t.rejectionReason,
    ],
  );
  return "added";
}

export async function setTemplateStatusByMetaId(
  q: Queryable,
  metaTemplateId: string,
  status: TemplateStatus,
  reason: string | null,
): Promise<boolean> {
  const { rowCount } = await q.query(
    `UPDATE wa_templates SET status = $2, rejection_reason = $3, status_at = now() WHERE meta_template_id = $1`,
    [metaTemplateId, status, reason],
  );
  return (rowCount ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

export type CampaignStatus = "draft" | "scheduled" | "sending" | "paused" | "done" | "cancelled";

export interface CampaignCounts {
  total: number;
  queued: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  skipped: number;
  cancelled: number;
  /** Recipients who replied or tapped a button. */
  replied: number;
  /** Recipients who opted out in reply to this campaign. */
  optedOut: number;
}

export interface WaCampaignRow {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string;
  segmentId: string;
  segmentName: string;
  templateId: string;
  templateName: string;
  templateCategory: "MARKETING" | "UTILITY";
  mapping: CampaignMapping;
  status: CampaignStatus;
  scheduledAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  pausedReason: string | null;
  costRate: number | null;
  createdAt: Date;
  counts: CampaignCounts;
}

const CAMPAIGN_SELECT = `
  SELECT c.id, c.name, c.owner_id AS "ownerId", o.name AS "ownerName", c.segment_id AS "segmentId", s.name AS "segmentName",
         c.template_id AS "templateId", t.name AS "templateName", t.category AS "templateCategory", c.mapping,
         c.status, c.scheduled_at AS "scheduledAt", c.started_at AS "startedAt", c.finished_at AS "finishedAt",
         c.paused_reason AS "pausedReason", c.cost_rate::float8 AS "costRate", c.created_at AS "createdAt",
         (SELECT json_build_object(
            'total', count(*),
            'queued', count(*) FILTER (WHERE m.status IN ('queued', 'sending')),
            'sent', count(*) FILTER (WHERE m.status IN ('sent', 'delivered', 'read')),
            'delivered', count(*) FILTER (WHERE m.status IN ('delivered', 'read')),
            'read', count(*) FILTER (WHERE m.status = 'read'),
            'failed', count(*) FILTER (WHERE m.status = 'failed'),
            'skipped', count(*) FILTER (WHERE m.status = 'skipped'),
            'cancelled', count(*) FILTER (WHERE m.status = 'cancelled'),
            'replied', count(*) FILTER (WHERE EXISTS (SELECT 1 FROM wa_inbound i WHERE i.message_id = m.id)),
            'optedOut', count(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM wa_inbound i WHERE i.message_id = m.id AND i.opt_intent = 'out')))
            FROM wa_messages m WHERE m.campaign_id = c.id) AS counts
    FROM wa_campaigns c
    JOIN users o ON o.id = c.owner_id
    JOIN wa_segments s ON s.id = c.segment_id
    JOIN wa_templates t ON t.id = c.template_id`;

export async function listCampaigns(user: SessionUser, q: Queryable = db): Promise<WaCampaignRow[]> {
  const p = new SqlParams();
  const { rows } = await q.query<WaCampaignRow>(
    `${CAMPAIGN_SELECT} WHERE ${ownerVisibleSql(user, p, "c.owner_id")} ORDER BY c.created_at DESC LIMIT 300`,
    p.values,
  );
  return rows;
}

export async function getCampaign(
  user: SessionUser | null,
  id: string,
  q: Queryable = db,
): Promise<WaCampaignRow | null> {
  const p = new SqlParams();
  const where = [`c.id = ${p.add(id)}`];
  if (user) where.push(ownerVisibleSql(user, p, "c.owner_id"));
  const { rows } = await q.query<WaCampaignRow>(`${CAMPAIGN_SELECT} WHERE ${where.join(" AND ")}`, p.values);
  return rows[0] ?? null;
}

export async function insertCampaign(
  q: Queryable,
  c: { name: string; ownerId: string; segmentId: string; templateId: string; mapping: CampaignMapping },
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO wa_campaigns (name, owner_id, segment_id, template_id, mapping) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [c.name, c.ownerId, c.segmentId, c.templateId, JSON.stringify(c.mapping)],
  );
  return rows[0].id;
}

export async function updateCampaign(
  q: Queryable,
  id: string,
  p: {
    name?: string;
    segmentId?: string;
    templateId?: string;
    mapping?: CampaignMapping;
    status?: CampaignStatus;
    scheduledAt?: Date | null;
    started?: boolean;
    finished?: boolean;
    pausedReason?: string | null;
    costRate?: number | null;
  },
  onlyIfStatus?: CampaignStatus[],
): Promise<boolean> {
  const sp = new SqlParams();
  const sets: string[] = [];
  if (p.name !== undefined) sets.push(`name = ${sp.add(p.name)}`);
  if (p.segmentId !== undefined) sets.push(`segment_id = ${sp.add(p.segmentId)}`);
  if (p.templateId !== undefined) sets.push(`template_id = ${sp.add(p.templateId)}`);
  if (p.mapping !== undefined) sets.push(`mapping = ${sp.add(JSON.stringify(p.mapping))}`);
  if (p.status !== undefined) sets.push(`status = ${sp.add(p.status)}`);
  if (p.scheduledAt !== undefined) sets.push(`scheduled_at = ${sp.add(p.scheduledAt)}`);
  if (p.started) sets.push(`started_at = COALESCE(started_at, now())`);
  if (p.finished) sets.push(`finished_at = now()`);
  if (p.pausedReason !== undefined) sets.push(`paused_reason = ${sp.add(p.pausedReason)}`);
  if (p.costRate !== undefined) sets.push(`cost_rate = ${sp.add(p.costRate)}`);
  if (!sets.length) return true;
  const guard = onlyIfStatus ? ` AND status = ANY(${sp.add(onlyIfStatus)}::text[])` : "";
  const { rowCount } = await q.query(
    `UPDATE wa_campaigns SET ${sets.join(", ")} WHERE id = ${sp.add(id)}${guard}`,
    sp.values,
  );
  return (rowCount ?? 0) > 0;
}

/** Scheduled campaigns whose time has come, locked so one process starts each. */
export async function claimDueCampaigns(q: Queryable): Promise<{ id: string }[]> {
  const { rows } = await q.query<{ id: string }>(
    `SELECT id FROM wa_campaigns WHERE status = 'scheduled' AND scheduled_at <= now()
      ORDER BY scheduled_at LIMIT 20 FOR UPDATE SKIP LOCKED`,
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export interface NewMessage {
  phone: string;
  name: string | null;
  leadId: string | null;
  vars: Record<string, string>;
  status: "queued" | "skipped";
  skipReason?: string | null;
}

export async function insertMessages(q: Queryable, campaignId: string, rows: NewMessage[]): Promise<number> {
  let n = 0;
  for (let i = 0; i < rows.length; i += 1000) {
    const chunk = rows.slice(i, i + 1000);
    const { rowCount } = await q.query(
      `INSERT INTO wa_messages (campaign_id, phone, name, lead_id, vars, status, skip_reason)
       SELECT $1, r.phone, r.name, r.lead_id, r.vars, r.status, r.skip_reason
         FROM jsonb_to_recordset($2::jsonb) AS r(phone text, name text, lead_id uuid, vars jsonb, status text, skip_reason text)
       ON CONFLICT (campaign_id, phone) DO NOTHING`,
      [
        campaignId,
        JSON.stringify(
          chunk.map((r) => ({
            phone: r.phone,
            name: r.name,
            lead_id: r.leadId,
            vars: r.vars,
            status: r.status,
            skip_reason: r.skipReason ?? null,
          })),
        ),
      ],
    );
    n += rowCount ?? 0;
  }
  return n;
}

export interface ClaimedMessage {
  id: string;
  campaignId: string;
  ownerId: string;
  phone: string;
  vars: Record<string, string>;
  attempts: number;
}

/**
 * Claims due messages of sending campaigns (status → 'sending'), at most `perOwner` for each
 * owner (their daily allowance) and `limit` overall. SKIP LOCKED keeps two processes apart.
 */
export async function claimMessages(
  q: Queryable,
  limit: number,
  allowance: Map<string, number>,
): Promise<ClaimedMessage[]> {
  const owners = [...allowance].filter(([, n]) => n > 0);
  if (owners.length === 0 || limit <= 0) return [];
  const { rows } = await q.query<ClaimedMessage>(
    `WITH allow AS (
       SELECT * FROM jsonb_to_recordset($2::jsonb) AS a(owner_id uuid, n int)
     ), ranked AS (
       SELECT m.id, c.owner_id,
              row_number() OVER (PARTITION BY c.owner_id ORDER BY m.next_attempt_at, m.created_at) AS rn
         FROM wa_messages m JOIN wa_campaigns c ON c.id = m.campaign_id
        WHERE m.status = 'queued' AND m.next_attempt_at <= now() AND c.status = 'sending'
          AND NOT EXISTS (SELECT 1 FROM wa_optouts o WHERE o.phone = m.phone)
     ), picked AS (
       SELECT r.id FROM ranked r JOIN allow a ON a.owner_id = r.owner_id WHERE r.rn <= a.n
        ORDER BY r.rn LIMIT $1
     )
     UPDATE wa_messages m SET status = 'sending', attempts = m.attempts + 1, next_attempt_at = now()
       FROM wa_campaigns c
      WHERE m.id IN (SELECT id FROM wa_messages WHERE id IN (SELECT id FROM picked) AND status = 'queued' FOR UPDATE SKIP LOCKED)
        AND c.id = m.campaign_id
      RETURNING m.id, m.campaign_id AS "campaignId", c.owner_id AS "ownerId", m.phone, m.vars, m.attempts`,
    [limit, JSON.stringify(owners.map(([owner_id, n]) => ({ owner_id, n })))],
  );
  return rows;
}

export async function markMessageSent(q: Queryable, id: string, wamid: string): Promise<void> {
  await q.query(
    `UPDATE wa_messages SET status = 'sent', wamid = $2, sent_at = now(), error_code = NULL, error_text = NULL WHERE id = $1`,
    [id, wamid],
  );
}

export async function markMessageFailed(q: Queryable, id: string, code: number | null, text: string): Promise<void> {
  await q.query(
    `UPDATE wa_messages SET status = 'failed', failed_at = now(), error_code = $2, error_text = $3 WHERE id = $1`,
    [id, code, text.slice(0, 500)],
  );
}

export async function requeueMessage(
  q: Queryable,
  id: string,
  delaySeconds: number,
  code: number | null,
  text: string,
) {
  await q.query(
    `UPDATE wa_messages SET status = 'queued', next_attempt_at = now() + make_interval(secs => $2),
            error_code = $3, error_text = $4 WHERE id = $1`,
    [id, delaySeconds, code, text.slice(0, 500)],
  );
}

/** Waiting messages to numbers that opted out after the campaign was launched → skipped. */
export async function skipOptedOutQueued(q: Queryable = db): Promise<number> {
  const { rowCount } = await q.query(
    `UPDATE wa_messages m SET status = 'skipped', skip_reason = 'opted_out'
      WHERE m.status = 'queued' AND EXISTS (SELECT 1 FROM wa_optouts o WHERE o.phone = m.phone)`,
  );
  return rowCount ?? 0;
}

/** Messages stuck in 'sending' (the process stopped mid-send): we can't know if Meta got them. */
export async function failStaleSending(q: Queryable = db): Promise<number> {
  const { rowCount } = await q.query(
    `UPDATE wa_messages SET status = 'failed', failed_at = now(), error_code = NULL,
            error_text = 'Unknown: the server stopped while sending. Not retried, to avoid sending twice.'
      WHERE status = 'sending' AND next_attempt_at < now() - interval '10 minutes'`,
  );
  return rowCount ?? 0;
}

/** Messages already sent today (IST) by each owner's campaigns. */
export async function sentTodayByOwner(ownerIds: string[], q: Queryable = db): Promise<Map<string, number>> {
  if (ownerIds.length === 0) return new Map();
  const { rows } = await q.query<{ ownerId: string; n: number }>(
    `SELECT c.owner_id AS "ownerId", count(*)::int AS n
       FROM wa_messages m JOIN wa_campaigns c ON c.id = m.campaign_id
      WHERE c.owner_id = ANY($1::uuid[])
        AND (m.status = 'sending' OR m.sent_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'))
      GROUP BY c.owner_id`,
    [ownerIds],
  );
  return new Map(rows.map((r) => [r.ownerId, r.n]));
}

/** Different numbers messaged in the last 24 hours (Meta's messaging limit counts these). */
export async function uniqueRecipients24h(q: Queryable = db): Promise<number> {
  const { rows } = await q.query<{ n: number }>(
    `SELECT count(DISTINCT phone)::int AS n FROM wa_messages
      WHERE status = 'sending' OR sent_at > now() - interval '24 hours'`,
  );
  return rows[0].n;
}

/** Owners (with their daily limit) of campaigns that have due messages. */
export async function sendingOwners(
  q: Queryable = db,
): Promise<{ ownerId: string; dailyLimit: number | null; role: string }[]> {
  const { rows } = await q.query<{ ownerId: string; dailyLimit: number | null; role: string }>(
    `SELECT DISTINCT c.owner_id AS "ownerId", u.whatsapp_daily_limit AS "dailyLimit", u.role
       FROM wa_campaigns c JOIN users u ON u.id = c.owner_id
      WHERE c.status = 'sending'
        AND EXISTS (SELECT 1 FROM wa_messages m WHERE m.campaign_id = c.id AND m.status = 'queued' AND m.next_attempt_at <= now())`,
  );
  return rows;
}

/** Sending campaigns with nothing left to send → done. */
export async function finishCompletedCampaigns(q: Queryable = db): Promise<number> {
  const { rowCount } = await q.query(
    `UPDATE wa_campaigns c SET status = 'done', finished_at = now()
      WHERE c.status = 'sending'
        AND NOT EXISTS (SELECT 1 FROM wa_messages m WHERE m.campaign_id = c.id AND m.status IN ('queued', 'sending'))`,
  );
  return rowCount ?? 0;
}

export async function cancelQueuedMessages(q: Queryable, campaignId: string): Promise<number> {
  const { rowCount } = await q.query(
    `UPDATE wa_messages SET status = 'cancelled' WHERE campaign_id = $1 AND status = 'queued'`,
    [campaignId],
  );
  return rowCount ?? 0;
}

/** What the media route needs to draw one recipient's picture. */
export async function getMessageForMedia(
  id: string,
  q: Queryable = db,
): Promise<{ vars: Record<string, string>; templateId: string } | null> {
  const { rows } = await q.query<{ vars: Record<string, string>; templateId: string }>(
    `SELECT m.vars, c.template_id AS "templateId" FROM wa_messages m JOIN wa_campaigns c ON c.id = m.campaign_id WHERE m.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Delivery statuses (from the webhook)
// ---------------------------------------------------------------------------

/**
 * Applies a Meta status to the message with that wamid. Only moves forward
 * (sent → delivered → read); "failed" counts only before delivery. Returns false when the wamid
 * isn't known (yet).
 */
export async function applyMessageStatus(
  q: Queryable,
  s: {
    wamid: string;
    status: string;
    at: Date;
    errorCode: number | null;
    errorText: string | null;
    billable: boolean | null;
  },
): Promise<boolean> {
  const { rows } = await q.query<{ id: string }>(`SELECT id FROM wa_messages WHERE wamid = $1`, [s.wamid]);
  if (!rows.length) return applyStatusTo(q, "wa_chat_messages", s);
  return applyStatusTo(q, "wa_messages", s);
}

/** The same forward-only status rules for campaign and chat messages. False when the wamid isn't there. */
async function applyStatusTo(
  q: Queryable,
  table: "wa_messages" | "wa_chat_messages",
  s: Parameters<typeof applyMessageStatus>[1],
): Promise<boolean> {
  if (table === "wa_chat_messages") {
    const { rows } = await q.query(`SELECT 1 FROM wa_chat_messages WHERE wamid = $1`, [s.wamid]);
    if (!rows.length) return false;
  }
  if (s.status === "failed") {
    await q.query(
      `UPDATE ${table} SET status = 'failed', failed_at = $2, error_code = $3, error_text = $4
        WHERE wamid = $1 AND status IN ('sending', 'sent')`,
      [s.wamid, s.at, s.errorCode, (s.errorText ?? "Failed").slice(0, 500)],
    );
  } else if (s.status === "sent" || s.status === "delivered" || s.status === "read") {
    const rank = { sent: 2, delivered: 3, read: 4 }[s.status];
    const billable = table === "wa_messages"; // only campaign messages record Meta's billing flag
    await q.query(
      `UPDATE ${table} SET
          status = CASE WHEN (CASE status WHEN 'sending' THEN 1 WHEN 'sent' THEN 2 WHEN 'delivered' THEN 3 WHEN 'read' THEN 4 ELSE 9 END) < $3
                        THEN $2 ELSE status END,
          sent_at = COALESCE(sent_at, $4),
          delivered_at = CASE WHEN $3 >= 3 THEN COALESCE(delivered_at, $4) ELSE delivered_at END,
          read_at = CASE WHEN $3 >= 4 THEN COALESCE(read_at, $4) ELSE read_at END
          ${billable ? ", billable = COALESCE($5, billable)" : ""}
        WHERE wamid = $1 AND status IN ('sending', 'sent', 'delivered', 'read')`,
      billable ? [s.wamid, s.status, rank, s.at, s.billable] : [s.wamid, s.status, rank, s.at],
    );
  }
  return true;
}

export async function pendingStatusEvents(
  q: Queryable,
  limit = 200,
): Promise<{ id: string; payload: Record<string, unknown>; receivedAt: Date }[]> {
  const { rows } = await q.query<{ id: string; payload: Record<string, unknown>; receivedAt: Date }>(
    `SELECT id::text, payload, received_at AS "receivedAt" FROM wa_webhook_events
      WHERE processed_at IS NULL AND kind IN ('status', 'template') ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,
    [limit],
  );
  return rows;
}

export async function markEventProcessed(q: Queryable, id: string): Promise<void> {
  await q.query(`UPDATE wa_webhook_events SET processed_at = now() WHERE id = $1::bigint`, [id]);
}

/** Campaigns whose owner lost WhatsApp access (or was deactivated) stop. */
export async function pauseCampaignsWithoutAccess(q: Queryable = db): Promise<number> {
  const { rowCount } = await q.query(
    `UPDATE wa_campaigns c SET status = 'paused', paused_reason = 'Stopped: the owner no longer has WhatsApp access.'
       FROM users u
      WHERE u.id = c.owner_id AND c.status IN ('sending', 'scheduled')
        AND u.role <> 'super_admin' AND (NOT u.whatsapp_access OR NOT u.is_active)`,
  );
  return rowCount ?? 0;
}

/** Pause every sending / scheduled campaign (WhatsApp switched off, token invalid …). */
export async function pauseAllCampaigns(reason: string, q: Queryable = db): Promise<number> {
  const { rowCount } = await q.query(
    `UPDATE wa_campaigns SET status = 'paused', paused_reason = $1 WHERE status IN ('sending', 'scheduled')`,
    [reason],
  );
  return rowCount ?? 0;
}
