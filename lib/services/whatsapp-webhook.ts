import "server-only";
import { db, type Queryable } from "@/lib/db/pool";
import { getWaAccount, insertInbound, insertWebhookEvent, patchWaAccount, setOptOut } from "@/lib/db/queries/whatsapp";
import { insertNotification } from "@/lib/db/queries/notifications";
import { applyMessageStatus } from "@/lib/db/queries/wa-campaigns";
import { chatAlertTarget } from "@/lib/db/queries/wa-chat";
import { withTransaction } from "@/lib/db/tx";
import { chatPath } from "@/lib/domain/wa-chat";
import { inboundText } from "@/lib/domain/wa-reports";
import { changeKind, optIntent, parseMessagesChange, webhookChanges } from "@/lib/domain/whatsapp";
import { logger } from "@/lib/logger";
import { applyTemplateEvent } from "@/lib/services/wa-templates";

export interface WebhookResult {
  changes: number;
  inbound: number;
  statuses: number;
  optedOut: number;
  optedIn: number;
  ignored: number;
}

/**
 * Applies one verified WhatsApp webhook. Every change is stored in wa_webhook_events.
 *  - people's messages → wa_inbound (once per wamid); STOP / "Stop promotions" opt the number out,
 *    START opts it back in
 *  - delivery statuses update the campaign message (sent → delivered → read, or failed); one that
 *    arrives before its message is recorded stays pending and the sender applies it later
 *  - template approvals / rejections update the template
 *  - quality / messaging-limit updates refresh the account row
 * Changes for another business account or phone number are ignored.
 */
export async function processWhatsAppWebhook(body: unknown): Promise<WebhookResult> {
  const account = await getWaAccount();
  const res: WebhookResult = { changes: 0, inbound: 0, statuses: 0, optedOut: 0, optedIn: 0, ignored: 0 };

  for (const change of webhookChanges(body)) {
    res.changes++;
    if (account.wabaId && change.wabaId && change.wabaId !== account.wabaId) {
      res.ignored++;
      continue;
    }
    const kind = changeKind(change.field);

    if (kind === "message") {
      const parsed = parseMessagesChange(change.value);
      if (account.phoneNumberId && parsed.phoneNumberId && parsed.phoneNumberId !== account.phoneNumberId) {
        res.ignored++;
        continue;
      }
      await withTransaction(async (tx) => {
        for (const m of parsed.messages) {
          const intent = optIntent(m.payload) ?? optIntent(m.body);
          const isNew = await insertInbound(tx, m, intent);
          if (!isNew) continue;
          res.inbound++;
          if (account.enabled && !intent) await alertOwner(tx, m.wamid, m.receivedAt);
          if (intent === "out") {
            const reason = m.type === "button" || m.type === "interactive" ? "button" : "reply";
            if (await setOptOut(tx, m.phone, true, reason)) res.optedOut++;
          } else if (intent === "in") {
            if (await setOptOut(tx, m.phone, false, "reply")) res.optedIn++;
          }
        }
        res.statuses += parsed.statuses.length;
        let allApplied = true;
        for (const s of parsed.statuses) if (!(await applyMessageStatus(tx, s))) allApplied = false;
        await insertWebhookEvent(tx, {
          field: change.field,
          kind: parsed.statuses.length ? "status" : "message",
          payload: change.value,
          // A status for a message not recorded yet (send still finishing) is retried by the sender.
          processed: allApplied,
        });
      });
      continue;
    }

    if (kind === "quality") {
      const v = change.value as { current_limit?: string; event?: string };
      if (v.current_limit) await patchWaAccount({ messagingLimit: v.current_limit });
      await insertWebhookEvent(db, { field: change.field, kind, payload: change.value, processed: true });
      continue;
    }

    if (kind === "template") await applyTemplateEvent(change.value);
    await insertWebhookEvent(db, { field: change.field, kind, payload: change.value, processed: true });
  }

  if (res.optedOut || res.optedIn) logger.info("whatsapp opt-out changes", { out: res.optedOut, in: res.optedIn });
  return res;
}

/**
 * In-app + push alert to the lead's owner (else the campaign's owner) about a new message.
 * At most one per chat per person every 30 minutes, so a burst of messages is one alert.
 */
async function alertOwner(tx: Queryable, wamid: string, receivedAt: Date) {
  const t = await chatAlertTarget(wamid, tx);
  if (!t) return;
  const text = inboundText(t.type, t.body);
  await insertNotification(tx, {
    userId: t.userId,
    type: "whatsapp_message",
    leadId: t.leadId,
    title: `WhatsApp from ${t.name}`,
    body: text.length > 140 ? `${text.slice(0, 139)}…` : text,
    url: t.canChat ? chatPath(t.phone) : t.leadId ? `/leads/${t.leadId}` : null,
    dedupeKey: `wa:${t.phone}:${t.userId}:${Math.floor(receivedAt.getTime() / 1_800_000)}`,
  });
}
