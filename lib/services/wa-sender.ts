import "server-only";
import { currentProjectId, db } from "@/lib/db/pool";
import {
  applyMessageStatus,
  claimDueCampaigns,
  claimMessages,
  failStaleSending,
  finishCompletedCampaigns,
  getCampaign,
  getTemplate,
  markEventProcessed,
  markMessageFailed,
  markMessageSent,
  pauseAllCampaigns,
  pauseCampaignsWithoutAccess,
  pendingStatusEvents,
  requeueMessage,
  sendingOwners,
  sentTodayByOwner,
  skipOptedOutQueued,
  uniqueRecipients24h,
  updateCampaign,
  type ClaimedMessage,
  type WaTemplateRow,
} from "@/lib/db/queries/wa-campaigns";
import { getWaAccount } from "@/lib/db/queries/whatsapp";
import { withTransaction } from "@/lib/db/tx";
import { classifySendError, tierLimit } from "@/lib/domain/wa-send";
import { buildSendTemplate, type CampaignMapping } from "@/lib/domain/wa-templates";
import { parseMessagesChange } from "@/lib/domain/whatsapp";
import { GraphError, sendTemplateMessage, type WaCredentials } from "@/lib/integrations/whatsapp/graph";
import { oncePerProject } from "@/lib/jobs/projects";
import { logger } from "@/lib/logger";
import { startCampaign } from "@/lib/services/wa-campaigns";
import { applyTemplateEvent } from "@/lib/services/wa-templates";
import { waCredentials } from "@/lib/services/whatsapp";
import { mediaUrl } from "@/lib/whatsapp/images";

/**
 * WhatsApp campaign sender. Runs every minute from the in-process scheduler and right after a
 * campaign is launched. Each run, for at most ~45 s:
 *   1. applies delivery / template updates that arrived before their message was known
 *   2. pauses campaigns whose owner lost access, or everything if WhatsApp was switched off
 *   3. starts scheduled campaigns that are due (recipients are worked out at that moment)
 *   4. sends queued messages within each owner's daily limit and the number's 24-hour limit
 * Messages are claimed with SKIP LOCKED, so two processes never send the same one, and a message
 * interrupted mid-send is marked failed rather than sent again.
 */

export interface SenderResult {
  started: number;
  sent: number;
  failed: number;
  retried: number;
  paused: number;
}

const TICK_BUDGET_MS = 45_000;
const BATCH = 100;
const CONCURRENCY = 8;
const UNLIMITED_PER_TICK = 5000;

/** One run per project at a time; overlapping calls for the same project share it. */
export const runWhatsAppSender = oncePerProject(senderOnce);

/** Fire-and-forget for the current project (scheduler tick, after a launch). */
export function kickWhatsAppSender(): void {
  void runWhatsAppSender().catch((err) => logger.error("whatsapp sender failed", { err }));
}

/** Delivery statuses / template updates stored by the webhook but not applied yet. */
export async function applyPendingEvents(): Promise<number> {
  return withTransaction(async (tx) => {
    const events = await pendingStatusEvents(tx);
    let done = 0;
    for (const e of events) {
      let complete = true;
      if (e.payload.message_template_id !== undefined) {
        await applyTemplateEvent(e.payload);
      } else {
        for (const s of parseMessagesChange(e.payload).statuses) {
          if (!(await applyMessageStatus(tx, s))) complete = false;
        }
      }
      // A status for a message we never knew (another app on the same number) is dropped after a day.
      if (complete || Date.now() - new Date(e.receivedAt).getTime() > 86_400_000) {
        await markEventProcessed(tx, e.id);
        done++;
      }
    }
    return done;
  });
}

async function senderOnce(): Promise<SenderResult> {
  const res: SenderResult = { started: 0, sent: 0, failed: 0, retried: 0, paused: 0 };
  /** Campaigns paused during this run: their other claimed messages go back to the queue. */
  const stopped = new Set<string>();
  await applyPendingEvents();
  res.paused += await pauseCampaignsWithoutAccess();

  const account = await getWaAccount();
  if (!account.enabled) {
    res.paused += await pauseAllCampaigns("Stopped: WhatsApp was switched off for the account.");
    return res;
  }
  const creds = await waCredentials();
  if (!creds) return res;

  // Scheduled campaigns that are due.
  for (;;) {
    const started = await withTransaction(async (tx) => {
      const due = await claimDueCampaigns(tx);
      for (const c of due) {
        const campaign = await getCampaign(null, c.id, tx);
        const template = campaign && (await getTemplate(campaign.templateId, tx));
        if (!template || template.status !== "approved") {
          await updateCampaign(tx, c.id, {
            status: "paused",
            pausedReason: "The template is no longer approved by Meta.",
          });
          continue;
        }
        await startCampaign(c.id, tx);
      }
      return due.length;
    });
    res.started += started;
    if (started < 20) break;
  }

  await failStaleSending();
  // Someone who replied STOP since launch must not get the rest of this or any other campaign.
  await skipOptedOutQueued();
  const tier = tierLimit(account.messagingLimit);
  const deadline = Date.now() + TICK_BUDGET_MS;
  const contexts = new Map<string, { template: WaTemplateRow; mapping: CampaignMapping } | null>();
  let stop = false;

  while (!stop && Date.now() < deadline) {
    const owners = await sendingOwners();
    if (owners.length === 0) break;
    const sentToday = await sentTodayByOwner(owners.map((o) => o.ownerId));
    const allowance = new Map(
      owners.map((o) => [
        o.ownerId,
        o.role === "super_admin" || o.dailyLimit === null
          ? UNLIMITED_PER_TICK
          : Math.max(0, o.dailyLimit - (sentToday.get(o.ownerId) ?? 0)),
      ]),
    );
    const tierLeft = tier === null ? BATCH : Math.max(0, tier - (await uniqueRecipients24h()));
    const batch = await withTransaction((tx) => claimMessages(tx, Math.min(BATCH, tierLeft), allowance));
    if (batch.length === 0) break; // nothing due, or everyone is at their limit for today

    let i = 0;
    const worker = async () => {
      while (i < batch.length && !stop) {
        const m = batch[i++];
        const outcome = await sendOne(creds, m, contexts, stopped);
        res[outcome.counter]++;
        if (outcome.stop) stop = true;
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    // Requeue anything a stop left claimed.
    for (const m of batch.slice(i)) await requeueMessage(db, m.id, 60, null, "Waiting to send");
  }

  await finishCompletedCampaigns();
  if (res.sent || res.failed || res.started) logger.info("whatsapp sender", { ...res });
  return res;
}

async function campaignContext(
  id: string,
  cache: Map<string, { template: WaTemplateRow; mapping: CampaignMapping } | null>,
) {
  if (!cache.has(id)) {
    const c = await getCampaign(null, id);
    const t = c && (await getTemplate(c.templateId));
    cache.set(id, c && t ? { template: t, mapping: c.mapping } : null);
  }
  return cache.get(id) ?? null;
}

async function sendOne(
  creds: WaCredentials,
  m: ClaimedMessage,
  contexts: Map<string, { template: WaTemplateRow; mapping: CampaignMapping } | null>,
  stoppedCampaigns: Set<string>,
): Promise<{ counter: "sent" | "failed" | "retried" | "paused"; stop?: boolean }> {
  if (stoppedCampaigns.has(m.campaignId)) {
    await requeueMessage(db, m.id, 0, null, "Campaign paused");
    return { counter: "paused" };
  }
  const ctx = await campaignContext(m.campaignId, contexts);
  if (!ctx) {
    await markMessageFailed(db, m.id, null, "The campaign or its template is missing.");
    return { counter: "failed" };
  }
  const link = ctx.template.headerType === "image" ? mediaUrl(m.id, await currentProjectId()) : null;
  const payload = buildSendTemplate(ctx.template, ctx.mapping, m.vars, link);
  try {
    const wamid = await sendTemplateMessage(creds, m.phone, payload);
    await markMessageSent(db, m.id, wamid);
    return { counter: "sent" };
  } catch (err) {
    if (!(err instanceof GraphError)) {
      logger.error("whatsapp send crashed", { messageId: m.id, err });
      await markMessageFailed(db, m.id, null, "Could not send (internal error).");
      return { counter: "failed" };
    }
    const d = classifySendError({ status: err.status, code: err.code, message: err.message }, m.attempts);
    switch (d.kind) {
      case "retry":
        await requeueMessage(db, m.id, d.delaySeconds, err.code ?? null, d.message);
        return { counter: "retried", stop: d.stopTick };
      case "fail":
        await markMessageFailed(db, m.id, err.code ?? null, d.message);
        return { counter: "failed" };
      case "pause_campaign":
        await requeueMessage(db, m.id, 0, err.code ?? null, d.message);
        stoppedCampaigns.add(m.campaignId);
        await updateCampaign(db, m.campaignId, { status: "paused", pausedReason: d.message }, ["sending"]);
        logger.warn("whatsapp campaign paused", { campaignId: m.campaignId, code: err.code, message: d.message });
        return { counter: "paused" };
      case "pause_all":
        await requeueMessage(db, m.id, 0, err.code ?? null, d.message);
        await pauseAllCampaigns(d.message);
        logger.warn("whatsapp sending paused", { code: err.code, message: d.message });
        return { counter: "paused", stop: true };
    }
  }
}
