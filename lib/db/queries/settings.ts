import { db, type Queryable } from "@/lib/db/pool";

/** Typed accessors for the `settings` key/value table. Defaults match 002_reference_data.sql. */
export const SETTING_DEFAULTS = {
  unattended_sla_minutes: 120,
  not_connected_escalation_attempts: 6,
  never_called_alert_hours: 24,
  follow_up_on_time_grace_minutes: 60,
  follow_up_reminder_minutes: 30,
  admins_can_manage_taxonomy: true,
  auto_stage_forward_only: true,
  reenquiry_no_reopen_status_codes: ["admitted"] as string[],
  daily_digest_hour_ist: 9,
  /** Last import's column choices, keyed by normalized header text. */
  import_last_mapping: {} as Record<string, string>,
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;
type SettingValue<K extends SettingKey> = (typeof SETTING_DEFAULTS)[K] extends readonly string[]
  ? string[]
  : (typeof SETTING_DEFAULTS)[K] extends boolean
    ? boolean
    : (typeof SETTING_DEFAULTS)[K];

export async function getSetting<K extends SettingKey>(key: K, q: Queryable = db): Promise<SettingValue<K>> {
  const { rows } = await q.query<{ value: unknown }>(`SELECT value FROM settings WHERE key = $1`, [key]);
  return (rows[0]?.value ?? SETTING_DEFAULTS[key]) as SettingValue<K>;
}

export async function setSetting(q: Queryable, key: string, value: unknown, updatedBy: string | null): Promise<void> {
  await q.query(
    `INSERT INTO settings (key, value, updated_by) VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (project_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by`,
    [key, JSON.stringify(value), updatedBy],
  );
}
