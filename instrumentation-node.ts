import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";

// Fail fast on bad configuration: better a crash at boot than a half-working server.
let env: ReturnType<typeof getEnv>;
try {
  env = getEnv();
  logger.info("server starting", { nodeEnv: env.NODE_ENV, appUrl: env.APP_URL });
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

// Reminders + push delivery every minute. The cron URL (/api/cron/tick) is a backup for hosts
// that put idle apps to sleep; both are safe to run together.
if (env.INTERNAL_SCHEDULER === "on" && env.NODE_ENV !== "test") {
  const { startInternalScheduler } = await import("@/lib/jobs/scheduler");
  startInternalScheduler();
}
