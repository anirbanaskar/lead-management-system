import { route } from "@/lib/api";
import { writeAudit } from "@/lib/db/queries/audit";
import { setSetting } from "@/lib/db/queries/settings";
import { withTransaction } from "@/lib/db/tx";
import { appSettingsSchema, getAppSettings } from "@/lib/services/settings";

export const GET = route({ auth: ["super_admin", "admin"] }, async () => ({ settings: await getAppSettings() }));

export const PATCH = route({ auth: ["super_admin"], body: appSettingsSchema }, async ({ body, user, ip }) => {
  const before = await getAppSettings();
  await withTransaction(async (tx) => {
    for (const [key, value] of Object.entries(body)) await setSetting(tx, key, value, user.id);
    const diff = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, [before[k as keyof typeof before], v]]));
    await writeAudit(tx, { actorId: user.id, entityType: "settings", action: "update", diff, ip });
  });
  return { settings: await getAppSettings() };
});
