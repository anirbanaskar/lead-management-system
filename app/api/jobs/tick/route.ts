import { route } from "@/lib/api";
import { assertCronSecret } from "@/lib/auth/cron";
import { runScheduledJobs } from "@/lib/jobs/scheduler";

/**
 * Backup trigger for reminders, push delivery and the Sheets sync (the server also runs this
 * every minute). Cron: curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://YOUR-DOMAIN/api/jobs/tick
 */
export const POST = route({ auth: "public", csrf: false }, async ({ req }) => {
  assertCronSecret(req);
  return runScheduledJobs();
});
