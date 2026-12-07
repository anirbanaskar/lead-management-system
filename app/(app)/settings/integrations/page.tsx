import type { Metadata } from "next";
import { IntegrationsManager } from "@/components/integrations/integrations-manager";
import { requireRole } from "@/lib/auth/guards";
import { intakeHealth, listRecentIntakes } from "@/lib/db/queries/intakes";
import { listForms, listMetaPages, unmatchedAnswers } from "@/lib/db/queries/integrations";
import { getLookups } from "@/lib/db/queries/taxonomy";
import { listActiveCallers } from "@/lib/db/queries/user-admin";
import { getEnv } from "@/lib/env";
import { metaConfigured } from "@/lib/integrations/meta/graph";

export const metadata: Metadata = { title: "Integrations" };

export default async function IntegrationsPage() {
  await requireRole("super_admin");
  const env = getEnv();
  const [pages, forms, intakes, health, lookups, callers, unmatched] = await Promise.all([
    listMetaPages(),
    listForms(),
    listRecentIntakes({ channels: ["meta", "google_ads", "webhook"], limit: 40 }),
    intakeHealth(),
    getLookups(),
    listActiveCallers(null),
    unmatchedAnswers(),
  ]);
  return (
    <IntegrationsManager
      appUrl={env.APP_URL}
      status={{
        meta: metaConfigured(),
        webhook: Boolean(env.INBOUND_WEBHOOK_SECRET),
        failing: health.failing,
        last24h: health.last24h,
      }}
      pages={pages}
      forms={forms}
      intakes={intakes}
      unmatched={unmatched}
      options={{
        centres: lookups.centres,
        classes: lookups.classes,
        programs: lookups.programs,
        sources: lookups.sources,
        callers: callers.map((c) => ({ id: c.id, name: c.name })),
      }}
    />
  );
}
