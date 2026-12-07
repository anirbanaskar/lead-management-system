import { route } from "@/lib/api";
import { assertCronSecret } from "@/lib/auth/cron";
import { forEachProject } from "@/lib/jobs/projects";
import { runSheetsSync, type SyncRunResult } from "@/lib/services/sheets-sync";

/** Drain every project's Google Sheets outbox now (the server also does this every minute). */
export const POST = route({ auth: "public", csrf: false }, async ({ req }) => {
  assertCronSecret(req);
  const results: Record<string, SyncRunResult> = {};
  await forEachProject("sheets sync", async (projectId) => {
    results[projectId] = await runSheetsSync();
  });
  return { projects: results };
});
