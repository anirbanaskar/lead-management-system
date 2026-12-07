import { scopeFor } from "@/lib/auth/roles";
import type { SessionUser } from "@/lib/auth/session";
import { db, type Queryable } from "@/lib/db/pool";
import { leadScopeSql, SqlParams } from "@/lib/db/sql";
import { ownerVisibleSql } from "@/lib/db/queries/whatsapp";
import { looksLikePhone, phoneSearchDigits } from "@/lib/domain/phone";
import type { ReplyShow, ReportShow } from "@/lib/domain/wa-reports";

const digitsOf = (q: string) => (looksLikePhone(q) ? phoneSearchDigits(q) : null);
/** ILIKE pattern for a search term, with %, _ and \ taken literally. */
const likeOf = (q: string) => `%${q.replace(/[%_\\]/g, "\\$&")}%`;

// ---------------------------------------------------------------------------
// Per-recipient campaign report
// ---------------------------------------------------------------------------

const SHOW_SQL: Record<ReportShow, string> = {
  all: "TRUE",
  delivered: "m.status IN ('delivered', 'read')",
  read: "m.status = 'read'",
  unread: "m.status = 'delivered'",
  not_delivered: "m.status = 'sent'",
  failed: "m.status = 'failed'",
  replied: "r.n > 0",
  opted_out: "r.opted_out",
  skipped: "m.status = 'skipped'",
  waiting: "m.status IN ('queued', 'sending')",
  cancelled: "m.status = 'cancelled'",
};

export interface ReportRow {
  id: string;
  phone: string;
  name: string | null;
  leadId: string | null;
  leadName: string | null;
  status: "queued" | "sending" | "sent" | "delivered" | "read" | "failed" | "skipped" | "cancelled";
  skipReason: string | null;
  errorCode: number | null;
  errorText: string | null;
  attempts: number;
  sentAt: Date | null;
  deliveredAt: Date | null;
  readAt: Date | null;
  failedAt: Date | null;
  replies: number;
  lastReply: string | null;
  lastReplyType: string | null;
  lastReplyAt: Date | null;
  optedOut: boolean;
}

const REPORT_FROM = `
    FROM wa_messages m
    LEFT JOIN leads l ON l.id = m.lead_id
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS n,
             (array_agg(i.body ORDER BY i.received_at DESC))[1] AS body,
             (array_agg(i.type ORDER BY i.received_at DESC))[1] AS type,
             max(i.received_at) AS at,
             coalesce(bool_or(i.opt_intent = 'out'), false) AS opted_out
        FROM wa_inbound i WHERE i.message_id = m.id
    ) r ON TRUE`;

function reportWhere(campaignId: string, f: { show: ReportShow; q?: string }, p: SqlParams): string {
  const where = [`m.campaign_id = ${p.add(campaignId)}`, SHOW_SQL[f.show]];
  const q = f.q?.trim();
  if (q) {
    const digits = digitsOf(q);
    where.push(
      digits
        ? `regexp_replace(m.phone, '\\D', '', 'g') LIKE ${p.add(`%${digits}%`)}`
        : `(m.name ILIKE ${p.add(likeOf(q))} OR l.full_name ILIKE ${p.add(likeOf(q))})`,
    );
  }
  return where.join(" AND ");
}

const REPORT_COLUMNS = `
  m.id, m.phone, m.name, m.lead_id AS "leadId", l.full_name AS "leadName", m.status, m.skip_reason AS "skipReason",
  m.error_code AS "errorCode", m.error_text AS "errorText", m.attempts, m.sent_at AS "sentAt",
  m.delivered_at AS "deliveredAt", m.read_at AS "readAt", m.failed_at AS "failedAt",
  r.n AS replies, r.body AS "lastReply", r.type AS "lastReplyType", r.at AS "lastReplyAt", r.opted_out AS "optedOut"`;

export async function listCampaignReport(
  campaignId: string,
  f: { show: ReportShow; q?: string; page: number; pageSize: number },
  q: Queryable = db,
): Promise<{ rows: ReportRow[]; total: number }> {
  const p = new SqlParams();
  const where = reportWhere(campaignId, f, p);
  const [{ rows }, count] = await Promise.all([
    q.query<ReportRow>(
      `SELECT ${REPORT_COLUMNS} ${REPORT_FROM} WHERE ${where}
        ORDER BY m.created_at, m.id LIMIT ${p.add(f.pageSize)} OFFSET ${p.add((f.page - 1) * f.pageSize)}`,
      p.values,
    ),
    (async () => {
      const cp = new SqlParams();
      const w = reportWhere(campaignId, f, cp);
      const { rows: c } = await q.query<{ n: number }>(
        `SELECT count(*)::int AS n ${REPORT_FROM} WHERE ${w}`,
        cp.values,
      );
      return c[0].n;
    })(),
  ]);
  return { rows, total: count };
}

/** Message ids for an export, in report order (at most `limit`). */
export async function listCampaignReportIds(
  campaignId: string,
  f: { show: ReportShow; q?: string },
  limit: number,
  q: Queryable = db,
): Promise<string[]> {
  const p = new SqlParams();
  const where = reportWhere(campaignId, f, p);
  const { rows } = await q.query<{ id: string }>(
    `SELECT m.id ${REPORT_FROM} WHERE ${where} ORDER BY m.created_at, m.id LIMIT ${p.add(limit)}`,
    p.values,
  );
  return rows.map((r) => r.id);
}

export async function reportRowsByIds(
  ids: string[],
  q: Queryable = db,
): Promise<(ReportRow & { vars: Record<string, string> })[]> {
  if (ids.length === 0) return [];
  const { rows } = await q.query<ReportRow & { vars: Record<string, string> }>(
    `SELECT ${REPORT_COLUMNS}, m.vars ${REPORT_FROM} WHERE m.id = ANY($1::uuid[])`,
    [ids],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
}

/** Why messages failed, most common first. */
export async function failureReasons(
  campaignId: string,
  q: Queryable = db,
): Promise<{ code: number | null; text: string; n: number }[]> {
  const { rows } = await q.query<{ code: number | null; text: string; n: number }>(
    `SELECT error_code AS code, min(error_text) AS text, count(*)::int AS n
       FROM wa_messages WHERE campaign_id = $1 AND status = 'failed'
      GROUP BY error_code ORDER BY n DESC LIMIT 8`,
    [campaignId],
  );
  return rows;
}

/** Button taps on a campaign (people, not taps: someone tapping twice counts once). */
export async function buttonTaps(campaignId: string, q: Queryable = db): Promise<{ text: string; n: number }[]> {
  const { rows } = await q.query<{ text: string; n: number }>(
    `SELECT coalesce(i.body, i.payload, '(button)') AS text, count(DISTINCT i.message_id)::int AS n
       FROM wa_inbound i JOIN wa_messages m ON m.id = i.message_id
      WHERE m.campaign_id = $1 AND i.type IN ('button', 'interactive')
      GROUP BY 1 ORDER BY n DESC LIMIT 10`,
    [campaignId],
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Replies inbox
// ---------------------------------------------------------------------------

export interface InboundRow {
  id: string;
  phone: string;
  profileName: string | null;
  type: string;
  body: string | null;
  optIntent: "out" | "in" | null;
  receivedAt: Date;
  leadId: string | null;
  leadName: string | null;
  campaignId: string | null;
  campaignName: string | null;
}

/**
 * People's WhatsApp messages the user may see: replies to campaigns they can see, and messages
 * from leads in their scope. The Super Admin and all-centre Admins see everything.
 */
export async function listInbound(
  user: SessionUser,
  f: { show: ReplyShow; q?: string; campaignId?: string; page: number; pageSize: number },
  q: Queryable = db,
): Promise<{ rows: InboundRow[]; total: number }> {
  const p = new SqlParams();
  const visible = ownerVisibleSql(user, p, "c.owner_id");
  const where: string[] = [];
  if (visible !== "TRUE")
    where.push(`((c.id IS NOT NULL AND ${visible}) OR (l.id IS NOT NULL AND ${leadScopeSql(scopeFor(user), p, "l")}))`);
  if (f.show === "campaign") where.push("i.message_id IS NOT NULL");
  if (f.show === "buttons") where.push("i.type IN ('button', 'interactive')");
  if (f.show === "opt_outs") where.push("i.opt_intent IS NOT NULL");
  if (f.campaignId) where.push(`c.id = ${p.add(f.campaignId)}`);
  const text = f.q?.trim();
  if (text) {
    const digits = digitsOf(text);
    const like = p.add(likeOf(text));
    where.push(
      digits
        ? `regexp_replace(i.phone, '\\D', '', 'g') LIKE ${p.add(`%${digits}%`)}`
        : `(i.body ILIKE ${like} OR i.profile_name ILIKE ${like} OR l.full_name ILIKE ${like})`,
    );
  }
  const from = `
    FROM wa_inbound i
    LEFT JOIN wa_messages m ON m.id = i.message_id
    LEFT JOIN wa_campaigns c ON c.id = m.campaign_id
    LEFT JOIN leads l ON l.id = i.lead_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`;
  const countValues = [...p.values];
  const { rows } = await q.query<InboundRow>(
    `SELECT i.id, i.phone, i.profile_name AS "profileName", i.type, i.body, i.opt_intent AS "optIntent",
            i.received_at AS "receivedAt", i.lead_id AS "leadId", l.full_name AS "leadName",
            c.id AS "campaignId", c.name AS "campaignName"
       ${from}
      ORDER BY i.received_at DESC, i.id
      LIMIT ${p.add(f.pageSize)} OFFSET ${p.add((f.page - 1) * f.pageSize)}`,
    p.values,
  );
  const { rows: c } = await q.query<{ n: number }>(`SELECT count(*)::int AS n ${from}`, countValues);
  return { rows, total: c[0].n };
}

// ---------------------------------------------------------------------------
// Opt-out list
// ---------------------------------------------------------------------------

export interface OptOutRow {
  phone: string;
  reason: "reply" | "button" | "manual";
  note: string | null;
  createdAt: Date;
  createdByName: string | null;
  leadId: string | null;
  leadName: string | null;
}

export async function listOptOuts(
  f: { q?: string; page: number; pageSize: number },
  q: Queryable = db,
): Promise<{ rows: OptOutRow[]; total: number }> {
  const p = new SqlParams();
  const where: string[] = [];
  const text = f.q?.trim();
  if (text) {
    const digits = digitsOf(text);
    where.push(
      digits
        ? `regexp_replace(o.phone, '\\D', '', 'g') LIKE ${p.add(`%${digits}%`)}`
        : `(o.note ILIKE ${p.add(likeOf(text))} OR l.full_name ILIKE ${p.add(likeOf(text))})`,
    );
  }
  const from = `
    FROM wa_optouts o
    LEFT JOIN users u ON u.id = o.created_by
    LEFT JOIN LATERAL (SELECT id, full_name FROM leads WHERE phone = o.phone ORDER BY created_at LIMIT 1) l ON TRUE
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`;
  const countValues = [...p.values];
  const { rows } = await q.query<OptOutRow>(
    `SELECT o.phone, o.reason, o.note, o.created_at AS "createdAt", u.name AS "createdByName",
            l.id AS "leadId", l.full_name AS "leadName"
       ${from}
      ORDER BY o.created_at DESC, o.phone
      LIMIT ${p.add(f.pageSize)} OFFSET ${p.add((f.page - 1) * f.pageSize)}`,
    p.values,
  );
  const { rows: c } = await q.query<{ n: number }>(`SELECT count(*)::int AS n ${from}`, countValues);
  return { rows, total: c[0].n };
}
