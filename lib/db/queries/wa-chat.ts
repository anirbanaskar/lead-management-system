import { scopeFor } from "@/lib/auth/roles";
import type { SessionUser } from "@/lib/auth/session";
import { db, type Queryable } from "@/lib/db/pool";
import { leadScopeSql, SqlParams } from "@/lib/db/sql";
import type { CampaignMapping } from "@/lib/domain/wa-templates";
import { ownerVisibleSql } from "@/lib/db/queries/whatsapp";
import { looksLikePhone, phoneSearchDigits } from "@/lib/domain/phone";

/**
 * Who can open the chat with a number: the Super Admin and all-centre Admins — every chat;
 * others — numbers of leads in their scope, numbers their visible campaigns went to, and chats
 * they have written in themselves.
 */
export function chatVisibleSql(user: SessionUser, p: SqlParams, phoneExpr: string): string {
  const campaigns = ownerVisibleSql(user, p, "vc.owner_id");
  if (campaigns === "TRUE") return "TRUE";
  return `(EXISTS (SELECT 1 FROM leads vl WHERE vl.phone = ${phoneExpr} AND ${leadScopeSql(scopeFor(user), p, "vl")})
        OR EXISTS (SELECT 1 FROM wa_messages vm JOIN wa_campaigns vc ON vc.id = vm.campaign_id
                    WHERE vm.phone = ${phoneExpr} AND ${campaigns})
        OR EXISTS (SELECT 1 FROM wa_chat_messages vcm WHERE vcm.phone = ${phoneExpr} AND vcm.sent_by = ${p.add(user.id)}))`;
}

export async function canSeeChat(user: SessionUser, phone: string, q: Queryable = db): Promise<boolean> {
  if (user.role === "super_admin" || (user.role === "admin" && user.centreIds.length === 0)) return true;
  const p = new SqlParams();
  const ph = p.add(phone);
  const { rows } = await q.query<{ ok: boolean }>(`SELECT ${chatVisibleSql(user, p, ph)} AS ok`, p.values);
  return rows[0].ok;
}

// ---------------------------------------------------------------------------
// Conversation list
// ---------------------------------------------------------------------------

export interface ConversationRow {
  phone: string;
  lastAt: Date;
  lastInboundAt: Date | null;
  leadId: string | null;
  leadName: string | null;
  assigneeName: string | null;
  profileName: string | null;
  lastDir: "in" | "out";
  lastBody: string | null;
  lastType: string;
  unread: number;
  optedOut: boolean;
}

export async function listConversations(
  user: SessionUser,
  f: { show: "all" | "unread" | "open"; q?: string; page: number; pageSize: number },
  q: Queryable = db,
): Promise<{ rows: ConversationRow[]; total: number }> {
  const p = new SqlParams();
  const me = p.add(user.id);
  const where = [chatVisibleSql(user, p, "c.phone")];
  const text = f.q?.trim();
  if (text) {
    const digits = looksLikePhone(text) ? phoneSearchDigits(text) : null;
    if (digits) where.push(`regexp_replace(c.phone, '\\D', '', 'g') LIKE ${p.add(`%${digits}%`)}`);
    else {
      const like = p.add(`%${text.replace(/[%_\\]/g, "\\$&")}%`);
      where.push(`(l.full_name ILIKE ${like} OR pn.profile_name ILIKE ${like})`);
    }
  }
  const outer: string[] = [];
  if (f.show === "unread") outer.push("x.unread > 0");
  if (f.show === "open") outer.push(`x."lastInboundAt" > now() - interval '24 hours'`);

  const inner = `
    WITH conv AS (
      SELECT phone, max(received_at) AS last_in, max(received_at) AS last_at FROM wa_inbound GROUP BY phone
      UNION ALL
      SELECT phone, NULL, max(created_at) FROM wa_chat_messages GROUP BY phone
    ), c AS (
      SELECT phone, max(last_in) AS last_in, max(last_at) AS last_at FROM conv GROUP BY phone
    )
    SELECT c.phone, c.last_at AS "lastAt", c.last_in AS "lastInboundAt",
           l.id AS "leadId", l.full_name AS "leadName", au.name AS "assigneeName", pn.profile_name AS "profileName",
           last.dir AS "lastDir", last.body AS "lastBody", last.type AS "lastType",
           (SELECT count(*)::int FROM wa_inbound ui
             WHERE ui.phone = c.phone AND ui.received_at > COALESCE(r.read_at, '-infinity'::timestamptz)) AS unread,
           EXISTS (SELECT 1 FROM wa_optouts o WHERE o.phone = c.phone) AS "optedOut"
      FROM c
      LEFT JOIN LATERAL (SELECT id, full_name, assigned_to FROM leads WHERE phone = c.phone ORDER BY created_at LIMIT 1) l ON TRUE
      LEFT JOIN users au ON au.id = l.assigned_to
      LEFT JOIN wa_chat_reads r ON r.user_id = ${me} AND r.phone = c.phone
      LEFT JOIN LATERAL (SELECT profile_name FROM wa_inbound
                          WHERE phone = c.phone AND profile_name IS NOT NULL ORDER BY received_at DESC LIMIT 1) pn ON TRUE
      LEFT JOIN LATERAL (
        SELECT * FROM (
          (SELECT 'in'::text AS dir, body, type, received_at AS at FROM wa_inbound
            WHERE phone = c.phone ORDER BY received_at DESC LIMIT 1)
          UNION ALL
          (SELECT 'out', body, kind, created_at FROM wa_chat_messages
            WHERE phone = c.phone ORDER BY created_at DESC LIMIT 1)
        ) z ORDER BY at DESC LIMIT 1
      ) last ON TRUE
     WHERE ${where.join(" AND ")}`;
  const outerWhere = outer.length ? `WHERE ${outer.join(" AND ")}` : "";
  const countValues = [...p.values];
  const { rows } = await q.query<ConversationRow>(
    `SELECT * FROM (${inner}) x ${outerWhere} ORDER BY x."lastAt" DESC, x.phone
      LIMIT ${p.add(f.pageSize)} OFFSET ${p.add((f.page - 1) * f.pageSize)}`,
    p.values,
  );
  const { rows: c } = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM (${inner}) x ${outerWhere}`,
    countValues,
  );
  return { rows, total: c[0].n };
}

/** Chats with unread messages, for the tab badge. */
export async function countUnreadChats(user: SessionUser, q: Queryable = db): Promise<number> {
  const p = new SqlParams();
  const me = p.add(user.id);
  const { rows } = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM (
       SELECT i.phone FROM wa_inbound i
         LEFT JOIN wa_chat_reads r ON r.user_id = ${me} AND r.phone = i.phone
        WHERE i.received_at > COALESCE(r.read_at, '-infinity'::timestamptz)
          AND i.received_at > now() - interval '30 days'
        GROUP BY i.phone
     ) u WHERE ${chatVisibleSql(user, p, "u.phone")}`,
    p.values,
  );
  return rows[0].n;
}

// ---------------------------------------------------------------------------
// One chat
// ---------------------------------------------------------------------------

export interface ChatHeader {
  phone: string;
  leadId: string | null;
  leadName: string | null;
  leadFields: Record<string, string> | null;
  assigneeName: string | null;
  profileName: string | null;
  lastInboundAt: Date | null;
  optedOut: boolean;
}

export async function getChatHeader(phone: string, q: Queryable = db): Promise<ChatHeader> {
  const { rows } = await q.query<{
    leadId: string | null;
    leadName: string | null;
    assigneeName: string | null;
    centre: string | null;
    className: string | null;
    program: string | null;
    city: string | null;
    stage: string | null;
    source: string | null;
    profileName: string | null;
    lastInboundAt: Date | null;
    optedOut: boolean;
  }>(
    `SELECT l.id AS "leadId", l.full_name AS "leadName", au.name AS "assigneeName", ce.name AS centre,
            cl.name AS "className", pr.name AS program, l.city, st.name AS stage, so.name AS source,
            (SELECT profile_name FROM wa_inbound WHERE phone = $1 AND profile_name IS NOT NULL
              ORDER BY received_at DESC LIMIT 1) AS "profileName",
            (SELECT max(received_at) FROM wa_inbound WHERE phone = $1) AS "lastInboundAt",
            EXISTS (SELECT 1 FROM wa_optouts WHERE phone = $1) AS "optedOut"
       FROM (SELECT 1) one
       LEFT JOIN LATERAL (SELECT * FROM leads WHERE phone = $1 ORDER BY created_at LIMIT 1) l ON TRUE
       LEFT JOIN users au ON au.id = l.assigned_to
       LEFT JOIN centres ce ON ce.id = l.centre_id
       LEFT JOIN classes cl ON cl.id = l.class_id
       LEFT JOIN programs pr ON pr.id = l.program_id
       LEFT JOIN pipeline_stages st ON st.id = l.current_stage_id
       LEFT JOIN lead_sources so ON so.id = l.source_id`,
    [phone],
  );
  const r = rows[0];
  const first = (n: string | null) => (n ?? "").trim().split(/\s+/)[0] ?? "";
  const name = r.leadName ?? r.profileName ?? "";
  return {
    phone,
    leadId: r.leadId,
    leadName: r.leadName,
    assigneeName: r.assigneeName,
    profileName: r.profileName,
    lastInboundAt: r.lastInboundAt,
    optedOut: r.optedOut,
    leadFields: {
      name,
      first_name: first(name),
      phone,
      centre: r.centre ?? "",
      class: r.className ?? "",
      program: r.program ?? "",
      city: r.city ?? "",
      stage: r.stage ?? "",
      source: r.source ?? "",
    },
  };
}

export type ThreadItem =
  | {
      kind: "in";
      id: string;
      at: Date;
      type: string;
      body: string | null;
      hasMedia: boolean;
      mediaMime: string | null;
      mediaName: string | null;
      optIntent: "out" | "in" | null;
    }
  | {
      kind: "chat";
      id: string;
      at: Date;
      body: string;
      chatKind: "text" | "template";
      status: string;
      errorText: string | null;
      byName: string;
    }
  | {
      kind: "campaign";
      id: string;
      at: Date;
      status: string;
      errorText: string | null;
      campaignId: string;
      campaignName: string;
      vars: Record<string, string>;
      mapping: CampaignMapping;
      template: { headerType: string; headerText: string | null; body: string; footer: string | null };
    };

/** The last `limit` messages with a number, oldest first. */
export async function getThread(phone: string, limit = 200, q: Queryable = db): Promise<ThreadItem[]> {
  const { rows } = await q.query<{ kind: string; id: string; at: Date; d: Record<string, unknown> }>(
    `SELECT * FROM (
       SELECT 'in' AS kind, i.id, i.received_at AS at,
              jsonb_build_object('type', i.type, 'body', i.body, 'hasMedia', i.media_id IS NOT NULL,
                                 'mediaMime', i.media_mime, 'mediaName', i.media_name, 'optIntent', i.opt_intent) AS d
         FROM wa_inbound i WHERE i.phone = $1
       UNION ALL
       SELECT 'chat', cm.id, cm.created_at,
              jsonb_build_object('body', cm.body, 'chatKind', cm.kind, 'status', cm.status,
                                 'errorText', cm.error_text, 'byName', u.name)
         FROM wa_chat_messages cm JOIN users u ON u.id = cm.sent_by WHERE cm.phone = $1
       UNION ALL
       SELECT 'campaign', m.id, COALESCE(m.sent_at, m.failed_at, m.created_at),
              jsonb_build_object('status', m.status, 'errorText', m.error_text, 'campaignId', c.id,
                                 'campaignName', c.name, 'vars', m.vars, 'mapping', c.mapping,
                                 'template', jsonb_build_object('headerType', t.header_type, 'headerText', t.header_text,
                                                                'body', t.body, 'footer', t.footer))
         FROM wa_messages m JOIN wa_campaigns c ON c.id = m.campaign_id JOIN wa_templates t ON t.id = c.template_id
        WHERE m.phone = $1 AND m.status IN ('sent', 'delivered', 'read', 'failed')
     ) x ORDER BY at DESC, id LIMIT $2`,
    [phone, limit],
  );
  return rows.reverse().map((r) => ({ kind: r.kind, id: r.id, at: r.at, ...r.d }) as ThreadItem);
}

/** Marks the chat read for this user up to now (their unread count goes to 0). */
export async function markChatRead(userId: string, phone: string, q: Queryable = db): Promise<void> {
  await q.query(
    `INSERT INTO wa_chat_reads (user_id, phone, read_at) VALUES ($1, $2, now())
     ON CONFLICT (project_id, user_id, phone) DO UPDATE SET read_at = now()`,
    [userId, phone],
  );
}

/** The newest message from this number still without a read receipt (blue ticks), claimed. */
export async function claimReadReceipt(phone: string, q: Queryable = db): Promise<string | null> {
  const { rows } = await q.query<{ wamid: string }>(
    `UPDATE wa_inbound SET read_receipt_at = now()
      WHERE id = (SELECT id FROM wa_inbound WHERE phone = $1 ORDER BY received_at DESC LIMIT 1)
        AND read_receipt_at IS NULL AND received_at > now() - interval '30 days'
      RETURNING wamid`,
    [phone],
  );
  return rows[0]?.wamid ?? null;
}

export async function getInboundMedia(
  id: string,
  q: Queryable = db,
): Promise<{ phone: string; mediaId: string; mime: string | null; name: string | null } | null> {
  const { rows } = await q.query<{ phone: string; mediaId: string; mime: string | null; name: string | null }>(
    `SELECT phone, media_id AS "mediaId", media_mime AS mime, media_name AS name
       FROM wa_inbound WHERE id = $1 AND media_id IS NOT NULL`,
    [id],
  );
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

export async function insertChatMessage(
  q: Queryable,
  m: {
    phone: string;
    leadId: string | null;
    sentBy: string;
    kind: "text" | "template";
    body: string;
    templateId?: string | null;
    templateVars?: unknown;
  },
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO wa_chat_messages (phone, lead_id, sent_by, kind, body, template_id, template_vars)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [
      m.phone,
      m.leadId,
      m.sentBy,
      m.kind,
      m.body,
      m.templateId ?? null,
      m.templateVars === undefined ? null : JSON.stringify(m.templateVars),
    ],
  );
  return rows[0].id;
}

export async function markChatSent(id: string, wamid: string, q: Queryable = db): Promise<void> {
  await q.query(
    `UPDATE wa_chat_messages SET status = 'sent', wamid = $2, sent_at = COALESCE(sent_at, now()) WHERE id = $1`,
    [id, wamid],
  );
}

export async function markChatFailed(id: string, code: number | null, text: string, q: Queryable = db): Promise<void> {
  await q.query(
    `UPDATE wa_chat_messages SET status = 'failed', failed_at = now(), error_code = $2, error_text = $3 WHERE id = $1`,
    [id, code, text.slice(0, 500)],
  );
}

/** Templates this user sent from chats today (IST) — they count toward their daily limit. */
export async function chatTemplatesToday(userId: string, q: Queryable = db): Promise<number> {
  const { rows } = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM wa_chat_messages
      WHERE sent_by = $1 AND kind = 'template' AND status <> 'failed'
        AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`,
    [userId],
  );
  return rows[0].n;
}

/** What the media route needs to draw a chat template's header picture. */
export async function getChatMessageForMedia(
  id: string,
  q: Queryable = db,
): Promise<{ vars: Record<string, string>; templateId: string } | null> {
  const { rows } = await q.query<{ vars: Record<string, string> | null; templateId: string | null }>(
    `SELECT template_vars -> 'fields' AS vars, template_id AS "templateId" FROM wa_chat_messages WHERE id = $1`,
    [id],
  );
  const r = rows[0];
  return r?.templateId ? { vars: r.vars ?? {}, templateId: r.templateId } : null;
}

// ---------------------------------------------------------------------------
// Alerts for new messages
// ---------------------------------------------------------------------------

/**
 * Who to alert about a message from this number: the lead's owner, else the owner of the campaign
 * it answers. Includes whether they can open WhatsApp chats (else the alert opens the lead).
 */
export async function chatAlertTarget(
  inboundWamid: string,
  q: Queryable = db,
): Promise<{
  userId: string;
  canChat: boolean;
  leadId: string | null;
  name: string;
  phone: string;
  body: string | null;
  type: string;
} | null> {
  const { rows } = await q.query<{
    userId: string | null;
    canChat: boolean;
    leadId: string | null;
    name: string;
    phone: string;
    body: string | null;
    type: string;
  }>(
    `SELECT u.id AS "userId",
            (u.role = 'super_admin' OR u.whatsapp_access) AS "canChat",
            l.id AS "leadId", COALESCE(l.full_name, i.profile_name, i.phone) AS name, i.phone, i.body, i.type
       FROM wa_inbound i
       LEFT JOIN leads l ON l.id = i.lead_id
       LEFT JOIN wa_messages m ON m.id = i.message_id
       LEFT JOIN wa_campaigns c ON c.id = m.campaign_id
       LEFT JOIN users u ON u.id = COALESCE(l.assigned_to, c.owner_id) AND u.is_active
      WHERE i.wamid = $1`,
    [inboundWamid],
  );
  const r = rows[0];
  return r?.userId ? { ...r, userId: r.userId } : null;
}
