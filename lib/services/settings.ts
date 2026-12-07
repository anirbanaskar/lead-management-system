import "server-only";
import { z } from "zod";
import { canManageGlobalSettings, canManageTaxonomy } from "@/lib/auth/roles";
import type { SessionUser } from "@/lib/auth/session";
import { getSetting } from "@/lib/db/queries/settings";
import { forbidden } from "@/lib/errors";
import { TAXONOMIES, type TaxonomyKind } from "@/lib/taxonomy";

export async function canEditTaxonomy(user: SessionUser, kind: TaxonomyKind): Promise<boolean> {
  if (TAXONOMIES[kind].permission === "global") return canManageGlobalSettings(user.role);
  return canManageTaxonomy(user.role, await getSetting("admins_can_manage_taxonomy"));
}

export async function assertCanEditTaxonomy(user: SessionUser, kind: TaxonomyKind): Promise<void> {
  if (!(await canEditTaxonomy(user, kind))) {
    throw forbidden(
      TAXONOMIES[kind].permission === "global"
        ? `Only the Super Admin can change ${TAXONOMIES[kind].label.toLowerCase()}.`
        : `The Super Admin hasn't allowed Admins to change ${TAXONOMIES[kind].label.toLowerCase()}.`,
    );
  }
}

/** Editable app settings (Super Admin). Keys match the `settings` table. */
export const appSettingsSchema = z
  .object({
    unattended_sla_minutes: z.number().int().min(5).max(10_080),
    not_connected_escalation_attempts: z.number().int().min(1).max(50),
    never_called_alert_hours: z.number().int().min(1).max(720),
    follow_up_on_time_grace_minutes: z.number().int().min(0).max(1440),
    follow_up_reminder_minutes: z.number().int().min(5).max(240),
    admins_can_manage_taxonomy: z.boolean(),
    auto_stage_forward_only: z.boolean(),
    daily_digest_hour_ist: z.number().int().min(-1).max(23),
  })
  .partial();
export type AppSettings = Required<z.infer<typeof appSettingsSchema>>;

export async function getAppSettings(): Promise<AppSettings> {
  const keys = Object.keys(appSettingsSchema.shape) as (keyof AppSettings)[];
  const values = await Promise.all(keys.map((k) => getSetting(k)));
  return Object.fromEntries(keys.map((k, i) => [k, values[i]])) as AppSettings;
}
