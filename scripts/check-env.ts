import "./_load-env";
import { getEnv } from "@/lib/env";

/**
 * Validates the full server configuration without starting the server (deploy.sh runs this
 * before building, so a typo never takes the site down):  ENV_FILE=/etc/lms/lms.env npm run env:check
 */
try {
  const env = getEnv();
  const on = (b: boolean) => (b ? "on" : "off");
  console.log(
    `env OK — ${env.NODE_ENV}, ${env.APP_URL}; push ${on(!!env.VAPID_PUBLIC_KEY)}, ` +
      `Meta ${on(!!env.META_APP_ID)}, website webhook ${on(!!env.INBOUND_WEBHOOK_SECRET)}, ` +
      `Sheets backup ${on(!!env.GOOGLE_SHEETS_SPREADSHEET_ID)}`,
  );
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
