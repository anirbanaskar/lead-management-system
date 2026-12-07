import "server-only";
import {
  currentIstHour,
  insertDailyDigests,
  insertFollowUpDueReminders,
  insertOverdueReminders,
  insertUnattendedAlerts,
} from "@/lib/db/queries/reminders";
import { purgeOldNotifications } from "@/lib/db/queries/notifications";
import { purgeExpiredRateLimits } from "@/lib/db/queries/rate-limits";
import { purgeOldSessions } from "@/lib/db/queries/sessions";
import { purgeDoneOutbox } from "@/lib/db/queries/sheets";
import { purgeWebhookEvents } from "@/lib/db/queries/whatsapp";
import { getSetting } from "@/lib/db/queries/settings";
import { asPlatform } from "@/lib/db/pool";
import { forEachProject } from "@/lib/jobs/projects";
import { logger } from "@/lib/logger";
import { dispatchPendingPushes } from "@/lib/push/dispatch";
import { retryDueIntakes } from "@/lib/services/intake-processor";
import { kickSheetsSync } from "@/lib/services/sheets-sync";
import { kickWhatsAppSender } from "@/lib/services/wa-sender";

export interface TickResult {
  followUpDue: number;
  overdue: number;
  unattended: number;
  digests: number;
  intakes: number;
  pushed: number;
  skipped: number;
}

let running: Promise<TickResult> | null = null;
let lastPurge = 0;

/**
 * One scheduler tick: create due reminders, then push everything pending.
 * Idempotent (dedupe keys + claimed rows), so the in-process timer and the cron URL can both
 * call it. Overlapping calls in one process share the same run.
 */
export function runScheduledJobs(): Promise<TickResult> {
  running ??= tick().finally(() => {
    running = null;
  });
  return running;
}

async function tick(): Promise<TickResult> {
  const total: TickResult = {
    followUpDue: 0,
    overdue: 0,
    unattended: 0,
    digests: 0,
    intakes: 0,
    pushed: 0,
    skipped: 0,
  };
  // Each project separately: its own settings, reminders, sender and Sheets backup.
  await forEachProject("scheduler tick", async () => {
    const r = await projectTick();
    for (const k of Object.keys(r) as (keyof ProjectTick)[]) total[k] += r[k];
  });
  // Pushes and housekeeping across all projects at once.
  const { sent, skipped } = await dispatchPendingPushes();
  total.pushed = sent;
  total.skipped = skipped;

  if (Date.now() - lastPurge > 6 * 60 * 60 * 1000) {
    lastPurge = Date.now();
    await asPlatform(async () => {
      await purgeOldSessions();
      await purgeDoneOutbox(30);
      await purgeOldNotifications();
      await purgeExpiredRateLimits();
      await purgeWebhookEvents();
    });
  }

  const { followUpDue, overdue, unattended, digests, intakes } = total;
  if (followUpDue + overdue + unattended + digests + intakes + sent > 0) logger.info("scheduler tick", { ...total });
  return total;
}

type ProjectTick = Pick<TickResult, "followUpDue" | "overdue" | "unattended" | "digests" | "intakes">;

/** One project's share of a tick (runs inside withProject). */
async function projectTick(): Promise<ProjectTick> {
  // The Sheets backup and WhatsApp sender run alongside (a full resync can take minutes).
  kickSheetsSync();
  kickWhatsAppSender();

  const [reminderMinutes, slaMinutes, digestHour] = await Promise.all([
    getSetting("follow_up_reminder_minutes"),
    getSetting("unattended_sla_minutes"),
    getSetting("daily_digest_hour_ist"),
  ]);

  // Leads accepted by a webhook but not finished (restart mid-way, Graph API down) go first,
  // so their "new lead" pushes leave in this same tick.
  const intakes = await retryDueIntakes().catch((err) => {
    logger.error("intake retry failed", { err: String(err) });
    return 0;
  });
  const followUpDue = await insertFollowUpDueReminders(reminderMinutes);
  const overdue = await insertOverdueReminders();
  const unattended = await insertUnattendedAlerts(slaMinutes);
  const digests = digestHour >= 0 && (await currentIstHour()) === digestHour ? await insertDailyDigests() : 0;
  return { followUpDue, overdue, unattended, digests, intakes };
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Started once from instrumentation when INTERNAL_SCHEDULER=on. */
export function startInternalScheduler(intervalMs = 60_000): void {
  if (timer) return;
  const run = () => runScheduledJobs().catch((err) => logger.error("scheduler tick failed", { err: String(err) }));
  setTimeout(run, 15_000); // let the server finish starting first
  timer = setInterval(run, intervalMs);
  timer.unref?.();
  logger.info("internal scheduler started", { intervalMs });
}
