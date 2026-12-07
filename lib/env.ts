import { z } from "zod";

/**
 * Environment validation. Everything is read through here; nothing else touches process.env.
 * `getEnv()` is called from instrumentation.ts at server start so a missing variable fails fast.
 * Integration groups (Meta, Google Sheets, inbound webhook) are optional until their milestone,
 * but if any variable of a group is set, the whole group must be valid.
 */

const base64Key32 = z
  .string()
  .refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 random bytes, base64-encoded");

const dbSchema = z.object({
  DATABASE_URL: z
    .string()
    .min(1)
    .refine((v) => /^postgres(ql)?:\/\//.test(v), "must be a postgres:// connection string"),
  /** `require` for Neon (default). `disable` only for a local Postgres during development. */
  DATABASE_SSL: z.enum(["require", "disable"]).default("require"),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(20).default(8),
  DATABASE_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(8000),
});

const serverSchema = dbSchema
  .extend({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_URL: z.url().transform((v) => v.replace(/\/+$/, "")),
    CRON_SECRET: z.string().min(24, "must be at least 24 characters"),
    APP_ENCRYPTION_KEY: base64Key32,
    /** Idle days before a session ends. Sessions also end on sign-out or when the user is disabled. */
    SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(3650).default(365),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

    // Web push (installable app). Generate once: npx web-push generate-vapid-keys
    VAPID_PUBLIC_KEY: z.string().min(40).optional(),
    VAPID_PRIVATE_KEY: z.string().min(20).optional(),
    /** Contact for push services, e.g. mailto:it@yourinstitute.in */
    VAPID_SUBJECT: z
      .string()
      .regex(/^(mailto:|https:\/\/)/, "must start with mailto: or https://")
      .optional(),
    /** Run reminders inside the Node server every minute (in addition to the cron URL). */
    INTERNAL_SCHEDULER: z.enum(["on", "off"]).default("on"),

    // Generic inbound webhook (Milestone 4)
    INBOUND_WEBHOOK_SECRET: z.string().min(24).optional(),

    // Meta Lead Ads (Milestone 4). Page tokens live encrypted in the meta_pages table.
    META_APP_ID: z.string().min(1).optional(),
    META_APP_SECRET: z.string().min(1).optional(),
    META_VERIFY_TOKEN: z.string().min(16).optional(),
    META_GRAPH_VERSION: z
      .string()
      .regex(/^v\d+\.\d+$/)
      .default("v24.0"),
    /** Only for tests against a mock Graph API. Leave unset in production. */
    META_GRAPH_BASE_URL: z
      .url()
      .transform((v) => v.replace(/\/+$/, ""))
      .default("https://graph.facebook.com"),

    // Google Sheets backup (Milestone 6)
    GOOGLE_SERVICE_ACCOUNT_JSON_BASE64: z.string().min(1).optional(),
    GOOGLE_SHEETS_SPREADSHEET_ID: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{20,}$/, "must be the ID from the sheet URL (…/spreadsheets/d/<ID>/edit)")
      .optional(),
    /** Only for tests against a mock Sheets API (skips Google sign-in). Leave unset in production. */
    GOOGLE_SHEETS_API_BASE_URL: z
      .url()
      .transform((v) => v.replace(/\/+$/, ""))
      .optional(),
  })
  .superRefine((env, ctx) => {
    const groups: Record<string, (keyof typeof env)[]> = {
      Meta: ["META_APP_ID", "META_APP_SECRET", "META_VERIFY_TOKEN"],
      "Web push": ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"],
      "Google Sheets": ["GOOGLE_SERVICE_ACCOUNT_JSON_BASE64", "GOOGLE_SHEETS_SPREADSHEET_ID"],
    };
    for (const [name, keys] of Object.entries(groups)) {
      const set = keys.filter((k) => env[k] !== undefined);
      if (set.length > 0 && set.length < keys.length) {
        for (const k of keys.filter((k) => env[k] === undefined)) {
          ctx.addIssue({ code: "custom", path: [k], message: `required when other ${name} variables are set` });
        }
      }
    }
  });

export type ServerEnv = z.infer<typeof serverSchema>;
export type DbEnv = z.infer<typeof dbSchema>;

function format(error: z.ZodError): string {
  return error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n");
}

function parse<T extends z.ZodType>(schema: T, label: string): z.infer<T> {
  // `KEY=` (blank) in an env file means "not set", not "set to an empty string".
  const source = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid ${label} environment variables:\n${format(result.error)}`);
  }
  return result.data;
}

let cachedServer: ServerEnv | undefined;
let cachedDb: DbEnv | undefined;

export function getEnv(): ServerEnv {
  return (cachedServer ??= parse(serverSchema, "server"));
}

/** Database-only subset, so CLI scripts (migrate, seed) don't need the full app config. */
export function getDbEnv(): DbEnv {
  return (cachedDb ??= parse(dbSchema, "database"));
}

export const isProduction = () => getEnv().NODE_ENV === "production";
