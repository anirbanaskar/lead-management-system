import { z } from "zod";
import { normalizePhone } from "@/lib/domain/phone";
import { UTM_PARAMS, type UtmParam } from "@/lib/domain/utm";

/** Shared by the API (server) and the lead forms (client). */

export const PRIORITIES = ["hot", "warm", "cold"] as const;
export type Priority = (typeof PRIORITIES)[number];

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const optUuid = z
  .union([z.uuid(), z.literal("")])
  .nullish()
  .transform((v) => (v ? v : null));

const requiredPhone = z
  .string()
  .trim()
  .min(1, "Phone number is required")
  .max(30)
  .transform((v, ctx) => {
    const r = normalizePhone(v);
    if (!r.ok) {
      ctx.addIssue({ code: "custom", message: r.reason });
      return z.NEVER;
    }
    return r.e164;
  });

const optionalPhone = z
  .string()
  .trim()
  .max(30)
  .nullish()
  .transform((v, ctx) => {
    if (!v) return null;
    const r = normalizePhone(v);
    if (!r.ok) {
      ctx.addIssue({ code: "custom", message: r.reason });
      return z.NEVER;
    }
    return r.e164;
  });

const optEmail = z
  .union([z.email("Enter a valid email").max(254), z.literal("")])
  .nullish()
  .transform((v) => (v ? v.toLowerCase() : null));

const marks = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((v, ctx) => {
    if (v === null || v === undefined || v === "") return null;
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      ctx.addIssue({ code: "custom", message: "Marks must be a percentage between 0 and 100" });
      return z.NEVER;
    }
    return Math.round(n * 100) / 100;
  });

/** Editable lead details (everything except ownership, stage and status). */
export const leadDetailsShape = {
  fullName: z.string().trim().min(2, "Enter the student's name").max(120),
  phone: requiredPhone,
  altPhone: optionalPhone,
  email: optEmail,
  city: optText(80),
  state: optText(80),
  centreId: z.uuid("Choose a centre"),
  classId: optUuid,
  programId: optUuid,
  schoolName: optText(160),
  board: optText(60),
  medium: optText(40),
  marksPercentage: marks,
  parentName: optText(120),
  parentPhone: optionalPhone,
  sourceId: z.uuid("Choose a source"),
  priority: z.enum(PRIORITIES).default("warm"),
};

export const createLeadSchema = z.object({
  ...leadDetailsShape,
  /** "auto" = round-robin; a user id = that caller; "unassigned" = Admin queue. Callers always get the lead. */
  assignTo: z.union([z.literal("auto"), z.literal("unassigned"), z.uuid()]).default("auto"),
  remarks: optText(2000),
});
export type CreateLeadInput = z.infer<typeof createLeadSchema>;

export const updateLeadSchema = z
  .object(leadDetailsShape)
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update.");
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;

export const noteSchema = z.object({ body: z.string().trim().min(1, "Write something").max(4000) });

export const stageChangeSchema = z.object({ stageId: z.uuid(), reason: optText(500) });

export const assignSchema = z.object({ assignTo: z.union([z.uuid(), z.literal("unassigned")]) });

const leadIds = z.array(z.uuid()).min(1, "Select at least one lead").max(500, "At most 500 leads at a time");
export const bulkAssignSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("user"), leadIds, userId: z.uuid() }),
  z.object({ mode: z.literal("round_robin"), leadIds }),
  z.object({ mode: z.literal("unassign"), leadIds }),
]);
export const bulkStageSchema = z.object({ leadIds, stageId: z.uuid() });

// ---------------------------------------------------------------------------
// List filters (URL query string ⇄ API ⇄ SQL)
// ---------------------------------------------------------------------------

const csvUuids = z
  .string()
  .optional()
  .transform((v) => (v ? v.split(",").filter((s) => z.uuid().safeParse(s).success) : []));
const csvEnum = <T extends string>(values: readonly T[]) =>
  z
    .string()
    .optional()
    .transform((v) => (v ? (v.split(",").filter((s) => (values as readonly string[]).includes(s)) as T[]) : []));
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .catch(undefined);

/** Exact UTM value (as captured), or "-" for "not set". Shared with the dashboard filters. */
const utmValue = z
  .string()
  .trim()
  .max(200)
  .optional()
  .transform((v) => v || undefined)
  .catch(undefined);
export const utmFilterShape = Object.fromEntries(UTM_PARAMS.map((k) => [k, utmValue])) as Record<
  UtmParam,
  typeof utmValue
>;

export const LEAD_SORTS = ["created", "name", "follow_up", "last_called", "priority", "stage"] as const;
export type LeadSort = (typeof LEAD_SORTS)[number];

export const leadFiltersSchema = z.object({
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => v || undefined),
  centre: csvUuids,
  class: csvUuids,
  program: csvUuids,
  status: csvUuids,
  stage: csvUuids,
  source: csvUuids,
  /** user ids and/or the word "unassigned" */
  owner: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").filter((s) => s === "unassigned" || z.uuid().safeParse(s).success) : [])),
  priority: csvEnum(PRIORITIES),
  followUp: z.enum(["overdue", "today", "upcoming", "none"]).optional().catch(undefined),
  neverCalled: z
    .enum(["1", "true"])
    .optional()
    .transform((v) => !!v)
    .catch(false),
  state: z.enum(["open", "closed", "all"]).default("all").catch("all"),
  from: isoDate,
  to: isoDate,
  // --- Drill-down filters used by dashboard links (not shown in the filter panel) ---
  /** Leads with an activity: any call, a connected call, or entering one of `evStage`. */
  ev: z.enum(["called", "connected", "entered"]).optional().catch(undefined),
  evFrom: isoDate,
  evTo: isoDate,
  /** Calls made by these users. */
  evBy: csvUuids,
  /** Calls logged with these statuses. */
  evStatus: csvUuids,
  /** Stages entered. */
  evStage: csvUuids,
  /** Campaign / form name (exact, as shown on the dashboard). "-" = none. */
  campaign: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((v) => v || undefined),
  ...utmFilterShape,
  /** Created at least this many hours ago. */
  minAge: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 365)
    .optional()
    .catch(undefined),
  sort: z.enum(LEAD_SORTS).default("created").catch("created"),
  dir: z.enum(["asc", "desc"]).default("desc").catch("desc"),
  page: z.coerce.number().int().min(1).max(10_000).default(1).catch(1),
  pageSize: z.coerce
    .number()
    .refine((n) => [25, 50, 100].includes(n))
    .default(25)
    .catch(25),
});
export type LeadFilters = z.infer<typeof leadFiltersSchema>;

/** Parse Next.js searchParams (string | string[]) into LeadFilters. */
export function parseLeadFilters(sp: Record<string, string | string[] | undefined>): LeadFilters {
  const flat = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : v]));
  return leadFiltersSchema.parse(flat);
}
