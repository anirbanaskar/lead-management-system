import type { SessionUser } from "@/lib/auth/session";
import { db, type Queryable } from "@/lib/db/pool";
import { SqlParams } from "@/lib/db/sql";
import type { InvalidRow, SegmentMemberInput, WaInboundMessage } from "@/lib/domain/whatsapp";

// ---------------------------------------------------------------------------
// Account (one row)
// ---------------------------------------------------------------------------

export interface WaAccountRow {
  enabled: boolean;
  wabaId: string | null;
  phoneNumberId: string | null;
  accessTokenEnc: string | null;
  tokenLast4: string | null;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
  messagingLimit: string | null;
  nameStatus: string | null;
  wabaName: string | null;
  currency: string | null;
  webhooksSubscribed: boolean;
  lastCheckedAt: Date | null;
  lastError: string | null;
  costMarketing: number;
  costUtility: number;
  updatedAt: Date;
}

export async function getWaAccount(q: Queryable = db): Promise<WaAccountRow> {
  const { rows } = await q.query<WaAccountRow>(
    `SELECT enabled, waba_id AS "wabaId", phone_number_id AS "phoneNumberId", access_token_enc AS "accessTokenEnc",
            token_last4 AS "tokenLast4", display_phone_number AS "displayPhoneNumber", verified_name AS "verifiedName",
            quality_rating AS "qualityRating", messaging_limit AS "messagingLimit", name_status AS "nameStatus",
            waba_name AS "wabaName", currency, webhooks_subscribed AS "webhooksSubscribed",
            last_checked_at AS "lastCheckedAt", last_error AS "lastError",
            cost_marketing::float8 AS "costMarketing", cost_utility::float8 AS "costUtility", updated_at AS "updatedAt"
       FROM wa_account WHERE id = 'main'`,
  );
  return rows[0];
}

const ACCOUNT_COLUMNS = {
  enabled: "enabled",
  wabaId: "waba_id",
  phoneNumberId: "phone_number_id",
  accessTokenEnc: "access_token_enc",
  tokenLast4: "token_last4",
  displayPhoneNumber: "display_phone_number",
  verifiedName: "verified_name",
  qualityRating: "quality_rating",
  messagingLimit: "messaging_limit",
  nameStatus: "name_status",
  wabaName: "waba_name",
  currency: "currency",
  webhooksSubscribed: "webhooks_subscribed",
  lastCheckedAt: "last_checked_at",
  lastError: "last_error",
  costMarketing: "cost_marketing",
  costUtility: "cost_utility",
  updatedBy: "updated_by",
} as const;

export type WaAccountPatch = Partial<Record<keyof typeof ACCOUNT_COLUMNS, unknown>>;

export async function patchWaAccount(patch: WaAccountPatch, q: Queryable = db): Promise<void> {
  const p = new SqlParams();
  const sets = Object.entries(patch)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${ACCOUNT_COLUMNS[k as keyof typeof ACCOUNT_COLUMNS]} = ${p.add(v)}`);
  if (sets.length === 0) return;
  await q.query(`UPDATE wa_account SET ${sets.join(", ")} WHERE id = 'main'`, p.values);
}

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

export interface WaAccessRow {
  id: string;
  name: string;
  email: string;
  role: "admin" | "caller";
  isActive: boolean;
  centreIds: string[];
  centreNames: string[];
  whatsappAccess: boolean;
  dailyLimit: number | null;
  grantedByName: string | null;
  grantedAt: Date | null;
}

/** Users whose WhatsApp access `actor` may change: everyone for the Super Admin, own-centre Callers for Admins. */
export async function listWaAccess(actor: SessionUser, q: Queryable = db): Promise<WaAccessRow[]> {
  const p = new SqlParams();
  const where = [`u.role <> 'super_admin'`];
  if (actor.role === "admin") {
    where.push(`u.role = 'caller'`);
    if (actor.centreIds.length) {
      where.push(
        `EXISTS (SELECT 1 FROM user_centres x WHERE x.user_id = u.id AND x.centre_id = ANY(${p.add(actor.centreIds)}::uuid[]))`,
      );
    }
  }
  const { rows } = await q.query<WaAccessRow>(
    `SELECT u.id, u.name, u.email, u.role, u.is_active AS "isActive",
            COALESCE(array_agg(uc.centre_id::text ORDER BY ce.sort_order) FILTER (WHERE uc.centre_id IS NOT NULL), '{}') AS "centreIds",
            COALESCE(array_agg(ce.name ORDER BY ce.sort_order) FILTER (WHERE ce.id IS NOT NULL), '{}') AS "centreNames",
            u.whatsapp_access AS "whatsappAccess", u.whatsapp_daily_limit AS "dailyLimit",
            g.name AS "grantedByName", u.whatsapp_granted_at AS "grantedAt"
       FROM users u
       LEFT JOIN user_centres uc ON uc.user_id = u.id
       LEFT JOIN centres ce ON ce.id = uc.centre_id
       LEFT JOIN users g ON g.id = u.whatsapp_granted_by
      WHERE ${where.join(" AND ")}
      GROUP BY u.id, g.name
      ORDER BY u.is_active DESC, u.role, lower(u.name)`,
    p.values,
  );
  return rows;
}

export async function setWaAccess(
  q: Queryable,
  userId: string,
  access: boolean,
  dailyLimit: number | null,
  grantedBy: string,
): Promise<{ before: { access: boolean; dailyLimit: number | null } }> {
  const { rows } = await q.query<{ access: boolean; dailyLimit: number | null }>(
    `SELECT whatsapp_access AS access, whatsapp_daily_limit AS "dailyLimit" FROM users WHERE id = $1 FOR UPDATE`,
    [userId],
  );
  await q.query(
    `UPDATE users SET whatsapp_access = $2, whatsapp_daily_limit = $3,
            whatsapp_granted_by = CASE WHEN $2 THEN $4::uuid ELSE whatsapp_granted_by END,
            whatsapp_granted_at = CASE WHEN $2 AND NOT whatsapp_access THEN now() ELSE whatsapp_granted_at END
      WHERE id = $1`,
    [userId, access, dailyLimit, grantedBy],
  );
  return { before: rows[0] };
}

// ---------------------------------------------------------------------------
// Visibility: whose segments / campaigns a user sees
// ---------------------------------------------------------------------------

/**
 * Super Admin and all-centre Admins: everyone's. Centre Admins: their own, plus anyone who shares
 * one of their centres. Callers: their own.
 */
export function ownerVisibleSql(user: SessionUser, p: SqlParams, col: string): string {
  if (user.role === "super_admin" || (user.role === "admin" && user.centreIds.length === 0)) return "TRUE";
  if (user.role === "caller") return `${col} = ${p.add(user.id)}`;
  return `(${col} = ${p.add(user.id)} OR EXISTS (SELECT 1 FROM user_centres oc WHERE oc.user_id = ${col}
            AND oc.centre_id = ANY(${p.add(user.centreIds)}::uuid[])))`;
}

// ---------------------------------------------------------------------------
// Segments
// ---------------------------------------------------------------------------

export interface WaSegmentRow {
  id: string;
  name: string;
  kind: "upload" | "lead_filter";
  ownerId: string;
  ownerName: string;
  leadFilters: Record<string, string> | null;
  fileName: string | null;
  columns: string[];
  memberCount: number;
  matchedLeads: number;
  invalidCount: number;
  duplicateCount: number;
  optedOut: number;
  archivedAt: Date | null;
  createdAt: Date;
}

const SEGMENT_SELECT = `
  SELECT s.id, s.name, s.kind, s.owner_id AS "ownerId", o.name AS "ownerName", s.lead_filters AS "leadFilters",
         s.file_name AS "fileName", s.columns, s.member_count AS "memberCount", s.matched_leads AS "matchedLeads",
         s.invalid_count AS "invalidCount", s.duplicate_count AS "duplicateCount",
         (SELECT count(*)::int FROM wa_segment_members m JOIN wa_optouts x ON x.phone = m.phone
           WHERE m.segment_id = s.id) AS "optedOut",
         s.archived_at AS "archivedAt", s.created_at AS "createdAt"
    FROM wa_segments s JOIN users o ON o.id = s.owner_id`;

export async function listSegments(
  user: SessionUser,
  opts: { archived?: boolean } = {},
  q: Queryable = db,
): Promise<WaSegmentRow[]> {
  const p = new SqlParams();
  const { rows } = await q.query<WaSegmentRow>(
    `${SEGMENT_SELECT}
      WHERE ${ownerVisibleSql(user, p, "s.owner_id")}
        AND ${opts.archived ? "s.archived_at IS NOT NULL" : "s.archived_at IS NULL"}
      ORDER BY s.created_at DESC
      LIMIT 500`,
    p.values,
  );
  return rows;
}

export async function getSegment(user: SessionUser, id: string, q: Queryable = db): Promise<WaSegmentRow | null> {
  const p = new SqlParams();
  const { rows } = await q.query<WaSegmentRow>(
    `${SEGMENT_SELECT} WHERE s.id = ${p.add(id)} AND ${ownerVisibleSql(user, p, "s.owner_id")}`,
    p.values,
  );
  return rows[0] ?? null;
}

export async function getSegmentInvalidRows(id: string, q: Queryable = db): Promise<InvalidRow[]> {
  const { rows } = await q.query<{ invalid: InvalidRow[] }>(
    `SELECT invalid_rows AS invalid FROM wa_segments WHERE id = $1`,
    [id],
  );
  return rows[0]?.invalid ?? [];
}

export async function insertSegment(
  q: Queryable,
  s: {
    name: string;
    kind: "upload" | "lead_filter";
    ownerId: string;
    leadFilters?: Record<string, string> | null;
    fileName?: string | null;
    columns?: string[];
    invalid?: InvalidRow[];
    invalidCount?: number;
    duplicateCount?: number;
  },
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO wa_segments (name, kind, owner_id, lead_filters, file_name, columns, invalid_rows, invalid_count, duplicate_count)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      s.name,
      s.kind,
      s.ownerId,
      s.leadFilters ? JSON.stringify(s.leadFilters) : null,
      s.fileName ?? null,
      s.columns ?? [],
      JSON.stringify((s.invalid ?? []).slice(0, 500)),
      s.invalidCount ?? 0,
      s.duplicateCount ?? 0,
    ],
  );
  return rows[0].id;
}

/** Bulk insert in chunks; each member is linked to the lead with that phone number, if any. */
export async function insertSegmentMembers(q: Queryable, segmentId: string, members: SegmentMemberInput[]) {
  for (let i = 0; i < members.length; i += 1000) {
    const chunk = members.slice(i, i + 1000);
    await q.query(
      `INSERT INTO wa_segment_members (segment_id, phone, name, data, lead_id, row_number)
       SELECT $1, m.phone, m.name, m.data, (SELECT l.id FROM leads l WHERE l.phone = m.phone LIMIT 1), m.row_number
         FROM jsonb_to_recordset($2::jsonb) AS m(phone text, name text, data jsonb, row_number int)
       ON CONFLICT DO NOTHING`,
      [
        segmentId,
        JSON.stringify(chunk.map((c) => ({ phone: c.phone, name: c.name, data: c.data, row_number: c.rowNumber }))),
      ],
    );
  }
  await q.query(
    `UPDATE wa_segments s SET
        member_count = (SELECT count(*) FROM wa_segment_members m WHERE m.segment_id = s.id),
        matched_leads = (SELECT count(*) FROM wa_segment_members m WHERE m.segment_id = s.id AND m.lead_id IS NOT NULL)
      WHERE s.id = $1`,
    [segmentId],
  );
}

export async function updateSegment(
  q: Queryable,
  id: string,
  patch: { name?: string; archived?: boolean },
): Promise<void> {
  const p = new SqlParams();
  const sets: string[] = [];
  if (patch.name !== undefined) sets.push(`name = ${p.add(patch.name)}`);
  if (patch.archived !== undefined) sets.push(`archived_at = ${patch.archived ? "now()" : "NULL"}`);
  if (sets.length === 0) return;
  await q.query(`UPDATE wa_segments SET ${sets.join(", ")} WHERE id = ${p.add(id)}`, p.values);
}

export interface WaMemberRow {
  phone: string;
  name: string | null;
  data: Record<string, string>;
  leadId: string | null;
  leadName: string | null;
  optedOut: boolean;
  rowNumber: number | null;
}

export async function listSegmentMembers(
  segmentId: string,
  opts: { page: number; pageSize: number; q?: string },
  db_: Queryable = db,
): Promise<{ rows: WaMemberRow[]; total: number }> {
  const p = new SqlParams();
  const where = [`m.segment_id = ${p.add(segmentId)}`];
  if (opts.q) {
    const like = p.add(`%${opts.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    where.push(`(m.phone LIKE ${like} OR m.name ILIKE ${like})`);
  }
  const { rows } = await db_.query<WaMemberRow & { total: string }>(
    `SELECT m.phone, m.name, m.data, m.lead_id AS "leadId", l.full_name AS "leadName",
            (x.phone IS NOT NULL) AS "optedOut", m.row_number AS "rowNumber", count(*) OVER () AS total
       FROM wa_segment_members m
       LEFT JOIN leads l ON l.id = m.lead_id
       LEFT JOIN wa_optouts x ON x.phone = m.phone
      WHERE ${where.join(" AND ")}
      ORDER BY m.row_number NULLS LAST, m.phone
      LIMIT ${p.add(opts.pageSize)} OFFSET ${p.add((opts.page - 1) * opts.pageSize)}`,
    p.values,
  );
  return { rows, total: rows.length ? Number(rows[0].total) : 0 };
}

/** Every member of an uploaded segment (campaign recipients). */
export async function allSegmentMembers(
  segmentId: string,
  q: Queryable = db,
): Promise<{ phone: string; name: string | null; data: Record<string, string>; leadId: string | null }[]> {
  const { rows } = await q.query<{
    phone: string;
    name: string | null;
    data: Record<string, string>;
    leadId: string | null;
  }>(
    `SELECT phone, name, data, lead_id AS "leadId" FROM wa_segment_members WHERE segment_id = $1 ORDER BY row_number NULLS LAST, phone`,
    [segmentId],
  );
  return rows;
}

/** Which of these numbers are opted out. */
export async function optedOutAmong(phones: string[], q: Queryable = db): Promise<Set<string>> {
  if (phones.length === 0) return new Set();
  const { rows } = await q.query<{ phone: string }>(`SELECT phone FROM wa_optouts WHERE phone = ANY($1::text[])`, [
    phones,
  ]);
  return new Set(rows.map((r) => r.phone));
}

// ---------------------------------------------------------------------------
// Opt-outs, inbound messages, webhook events
// ---------------------------------------------------------------------------

export async function setOptOut(
  q: Queryable,
  phone: string,
  out: boolean,
  reason: "reply" | "button" | "manual",
  by: string | null = null,
  note: string | null = null,
): Promise<boolean> {
  const { rowCount } = out
    ? await q.query(
        `INSERT INTO wa_optouts (phone, reason, note, created_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (project_id, phone) DO NOTHING`,
        [phone, reason, note, by],
      )
    : await q.query(`DELETE FROM wa_optouts WHERE phone = $1`, [phone]);
  return (rowCount ?? 0) > 0;
}

export async function countOptOuts(q: Queryable = db): Promise<number> {
  const { rows } = await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM wa_optouts`);
  return rows[0].n;
}

/**
 * Stores a person's message once (webhooks repeat). Returns false for a repeat.
 * It is tied to the campaign message it answers: the one it quotes (button taps, swipe-replies),
 * otherwise the latest campaign message sent to that number in the 7 days before. The lead is the
 * campaign message's lead, else the lead with that mobile number.
 */
export async function insertInbound(
  q: Queryable,
  m: WaInboundMessage,
  optIntent: "out" | "in" | null = null,
): Promise<boolean> {
  const { rowCount } = await q.query(
    `WITH msg AS (
       SELECT id, lead_id FROM (
         SELECT id, lead_id, 0 AS pri, sent_at FROM wa_messages WHERE $7::text IS NOT NULL AND wamid = $7
         UNION ALL
         SELECT id, lead_id, 1, sent_at FROM wa_messages
          WHERE phone = $2 AND sent_at IS NOT NULL AND sent_at <= $8 AND sent_at > $8::timestamptz - interval '7 days'
       ) x ORDER BY pri, sent_at DESC NULLS LAST LIMIT 1
     )
     INSERT INTO wa_inbound (wamid, phone, profile_name, lead_id, type, body, payload, context_wamid, received_at,
                             message_id, opt_intent, media_id, media_mime, media_name)
     VALUES ($1, $2, $3,
             COALESCE((SELECT lead_id FROM msg), (SELECT id FROM leads WHERE phone = $2 ORDER BY created_at LIMIT 1)),
             $4, $5, $6, $7, $8, (SELECT id FROM msg), $9, $10, $11, $12)
     ON CONFLICT (wamid) DO NOTHING`,
    [
      m.wamid,
      m.phone,
      m.profileName,
      m.type,
      m.body,
      m.payload,
      m.contextWamid,
      m.receivedAt,
      optIntent,
      m.media?.id ?? null,
      m.media?.mime ?? null,
      m.media?.name ?? null,
    ],
  );
  return (rowCount ?? 0) > 0;
}

/** Whether a number is on the opt-out list, and how it got there. */
export async function getOptOut(
  phone: string,
  q: Queryable = db,
): Promise<{ reason: string; createdAt: Date; note: string | null } | null> {
  const { rows } = await q.query<{ reason: string; createdAt: Date; note: string | null }>(
    `SELECT reason, created_at AS "createdAt", note FROM wa_optouts WHERE phone = $1`,
    [phone],
  );
  return rows[0] ?? null;
}

export async function insertWebhookEvent(
  q: Queryable,
  e: { field: string; kind: string; payload: unknown; processed: boolean },
): Promise<void> {
  await q.query(
    `INSERT INTO wa_webhook_events (field, kind, payload, processed_at)
     VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END)`,
    [e.field, e.kind, JSON.stringify(e.payload), e.processed],
  );
}

export async function webhookStats(
  q: Queryable = db,
): Promise<{ last: Date | null; last24h: number; pending: number }> {
  const { rows } = await q.query<{ last: Date | null; last24h: number; pending: number }>(
    `SELECT max(received_at) AS last,
            count(*) FILTER (WHERE received_at > now() - interval '24 hours')::int AS last24h,
            count(*) FILTER (WHERE processed_at IS NULL)::int AS pending
       FROM wa_webhook_events`,
  );
  return rows[0];
}

/** Housekeeping: processed webhook events after 30 days. */
export async function purgeWebhookEvents(q: Queryable = db): Promise<number> {
  const { rowCount } = await q.query(
    `DELETE FROM wa_webhook_events WHERE processed_at IS NOT NULL AND received_at < now() - interval '30 days'`,
  );
  return rowCount ?? 0;
}
