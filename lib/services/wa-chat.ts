import "server-only";
import type { SessionUser } from "@/lib/auth/session";
import { currentProjectId, db } from "@/lib/db/pool";
import { enforceRateLimit } from "@/lib/db/queries/rate-limits";
import { getTemplate, listTemplates, sentTodayByOwner } from "@/lib/db/queries/wa-campaigns";
import {
  canSeeChat,
  chatTemplatesToday,
  claimReadReceipt,
  countUnreadChats,
  getChatHeader,
  getInboundMedia,
  getThread,
  insertChatMessage,
  listConversations,
  markChatFailed,
  markChatRead,
  markChatSent,
  type ThreadItem,
} from "@/lib/db/queries/wa-chat";
import { chatSendErrorText, cleanChatText, replyWindow } from "@/lib/domain/wa-chat";
import {
  buildSendTemplate,
  mappingComplete,
  previewText,
  templateVarSlots,
  type CampaignMapping,
} from "@/lib/domain/wa-templates";
import { badRequest, conflict, forbidden, HttpError, notFound } from "@/lib/errors";
import {
  downloadMedia,
  GraphError,
  markMessageRead,
  sendTemplateMessage,
  sendTextMessage,
} from "@/lib/integrations/whatsapp/graph";
import { logger } from "@/lib/logger";
import { assertWhatsApp, waCredentials } from "@/lib/services/whatsapp";
import { chatMediaUrl } from "@/lib/whatsapp/images";

/**
 * WhatsApp chat from the CRM (Milestone 9), through the same official business number as
 * campaigns. Free text only inside the 24-hour window after the person last wrote; a template
 * otherwise. Who can open which chat: see chatVisibleSql.
 */

export const CHAT_PAGE = 50;

export async function listChats(user: SessionUser, f: { show: "all" | "unread" | "open"; q?: string; page: number }) {
  assertWhatsApp(user);
  return { ...(await listConversations(user, { ...f, pageSize: CHAT_PAGE })), now: Date.now() };
}

export async function unreadChatCount(user: SessionUser): Promise<number> {
  if (!user.waEnabled || !user.waAccess) return 0;
  return countUnreadChats(user);
}

async function assertChat(user: SessionUser, phone: string) {
  assertWhatsApp(user);
  if (!(await canSeeChat(user, phone))) throw notFound("Chat not found.");
}

/** Text a campaign message showed the person (header, body, footer). */
function campaignText(item: Extract<ThreadItem, { kind: "campaign" }>): string {
  const t = previewText(item.template, item.mapping, item.vars ?? {});
  return [t.header, t.body, t.footer].filter(Boolean).join("\n\n");
}

export type ThreadView = (ThreadItem & { text?: string })[];

/**
 * Opens a chat: header, the last 200 messages, approved templates for the composer. Marks it
 * read for this user and sends WhatsApp's read receipt for the person's latest message.
 */
export async function openChat(user: SessionUser, phone: string) {
  await assertChat(user, phone);
  const [header, thread, templates] = await Promise.all([
    getChatHeader(phone),
    getThread(phone),
    listTemplates({ approvedOnly: true }),
  ]);
  await markChatRead(user.id, phone);
  void sendReadReceipt(phone);
  return {
    header,
    window: replyWindow(header.lastInboundAt),
    thread: thread.map((i) => (i.kind === "campaign" ? { ...i, text: campaignText(i) } : i)) as ThreadView,
    templates: templates
      .filter((t) => !t.archivedAt)
      .map((t) => ({
        id: t.id,
        name: t.name,
        language: t.language,
        category: t.category,
        headerType: t.headerType,
        headerText: t.headerText,
        headerImageMode: t.headerImageMode,
        body: t.body,
        footer: t.footer,
        buttons: t.buttons,
        examples: t.examples,
      })),
  };
}

async function sendReadReceipt(phone: string) {
  try {
    const wamid = await claimReadReceipt(phone);
    if (!wamid) return;
    const creds = await waCredentials();
    if (creds) await markMessageRead(creds, wamid);
  } catch (err) {
    logger.warn("whatsapp read receipt failed", { err: err instanceof Error ? err.message : String(err) });
  }
}

async function credsOrFail() {
  const creds = await waCredentials();
  if (!creds) throw conflict("WhatsApp isn't connected. Ask the Super Admin to check WhatsApp → Settings.");
  return creds;
}

async function deliver(id: string, send: () => Promise<string>) {
  try {
    const wamid = await send();
    await markChatSent(id, wamid);
    return { id, status: "sent" as const };
  } catch (err) {
    const code = err instanceof GraphError ? err.code : undefined;
    const message = chatSendErrorText(
      code,
      err instanceof GraphError ? err.message : "Could not send (internal error).",
    );
    if (!(err instanceof GraphError)) logger.error("whatsapp chat send crashed", { id, err });
    await markChatFailed(id, code ?? null, message);
    throw new HttpError(502, message, "whatsapp_refused");
  }
}

export async function sendChatText(user: SessionUser, phone: string, text: string) {
  await assertChat(user, phone);
  await enforceRateLimit(`wa-chat:${user.id}`, 30, 60);
  const body = cleanChatText(text);
  if (!body) throw badRequest("Write a message (up to 4,096 characters).");
  const header = await getChatHeader(phone);
  if (!replyWindow(header.lastInboundAt).open)
    throw conflict("More than 24 hours have passed since they last wrote, so only a template can be sent now.");
  const creds = await credsOrFail();
  const id = await insertChatMessage(db, { phone, leadId: header.leadId, sentBy: user.id, kind: "text", body });
  return deliver(id, () => sendTextMessage(creds, phone, body));
}

export interface ChatTemplateInput {
  templateId: string;
  /** Values for {{1}}, {{2}} … — may themselves use {{first_name}}, {{program}} … */
  body: string[];
  header?: string;
  url?: string;
}

async function assertDailyRoom(user: SessionUser) {
  if (user.role === "super_admin") return;
  const { rows } = await db.query<{ limit: number | null }>(
    `SELECT whatsapp_daily_limit AS "limit" FROM users WHERE id = $1`,
    [user.id],
  );
  const limit = rows[0]?.limit ?? null;
  if (limit === null) return;
  const used = ((await sentTodayByOwner([user.id])).get(user.id) ?? 0) + (await chatTemplatesToday(user.id));
  if (used >= limit)
    throw forbidden(
      `You've used today's WhatsApp limit (${limit.toLocaleString("en-IN")} messages). It resets at midnight.`,
    );
}

export async function sendChatTemplate(user: SessionUser, phone: string, input: ChatTemplateInput) {
  await assertChat(user, phone);
  await enforceRateLimit(`wa-chat:${user.id}`, 30, 60);
  const t = await getTemplate(input.templateId);
  if (!t || t.archivedAt || t.status !== "approved") throw badRequest("Choose a template Meta has approved.");
  const header = await getChatHeader(phone);
  if (header.optedOut)
    throw forbidden(
      "This number is on the opt-out list, so templates can't be sent. You can still reply within 24 hours after they write.",
    );
  if (t.headerType === "image" && !t.headerImageMode)
    throw badRequest("Choose this template's picture on its page first (it was made in WhatsApp Manager).");
  await assertDailyRoom(user);

  const mapping: CampaignMapping = {
    body: input.body.map((v) => ({ source: "text", value: v })),
    header: input.header !== undefined ? { source: "text", value: input.header } : undefined,
    url: input.url !== undefined ? { source: "text", value: input.url } : undefined,
  };
  if (mappingComplete(templateVarSlots(t), mapping))
    throw badRequest("Fill in every value the template needs (message, header and link ending).");
  const fields = header.leadFields ?? {};
  const p = previewText(t, mapping, fields);
  const body = [p.header, p.body, p.footer].filter(Boolean).join("\n\n");

  const creds = await credsOrFail();
  const id = await insertChatMessage(db, {
    phone,
    leadId: header.leadId,
    sentBy: user.id,
    kind: "template",
    body,
    templateId: t.id,
    templateVars: { mapping, fields },
  });
  const link = t.headerType === "image" ? chatMediaUrl(id, await currentProjectId()) : null;
  return deliver(id, () => sendTemplateMessage(creds, phone, buildSendTemplate(t, mapping, fields, link)));
}

/** A file someone sent, streamed through the CRM (Meta's links need the token and expire). */
export async function getChatMedia(user: SessionUser, inboundId: string) {
  assertWhatsApp(user);
  const m = await getInboundMedia(inboundId);
  if (!m || !(await canSeeChat(user, m.phone))) throw notFound("File not found.");
  await enforceRateLimit(`wa-media-in:${user.id}`, 120, 60);
  const creds = await credsOrFail();
  const file = await downloadMedia(creds, m.mediaId).catch((err) => {
    if (err instanceof GraphError && err.status === 413) throw badRequest(err.message);
    throw err;
  });
  if (!file) throw notFound("WhatsApp no longer has this file (files are kept about 30 days).");
  return { ...file, name: m.name };
}
