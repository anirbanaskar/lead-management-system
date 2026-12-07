import { z } from "zod";
import { REPLY_SHOW, REPORT_SHOW } from "@/lib/domain/wa-reports";

const numericId = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{5,25}$/, `${label} is the long number from WhatsApp Manager (digits only).`);

/** Settings → WhatsApp (Super Admin). Leave the token out to keep the saved one. */
export const waAccountSchema = z.object({
  wabaId: numericId("WhatsApp Business Account ID").optional(),
  phoneNumberId: numericId("Phone number ID").optional(),
  token: z
    .string()
    .trim()
    .min(50, "That doesn't look like a WhatsApp access token.")
    .max(1000)
    .regex(/^[A-Za-z0-9_\-.|]+$/, "Paste the token exactly as copied (no spaces or quotes).")
    .optional(),
  enabled: z.boolean().optional(),
  costMarketing: z.number().min(0).max(100).optional(),
  costUtility: z.number().min(0).max(100).optional(),
});
export type WaAccountInput = z.infer<typeof waAccountSchema>;

/** Grant / change / remove one user's WhatsApp access. `dailyLimit` null = no limit. */
export const waAccessSchema = z.object({
  access: z.boolean(),
  dailyLimit: z.number().int().min(0).max(1_000_000).nullable().optional(),
});

export const segmentNameSchema = z.string().trim().min(1, "Give the segment a name").max(120);

/** A segment from the lead list filters (the lead list's query string). */
export const leadFilterSegmentSchema = z.object({
  name: segmentNameSchema,
  query: z.string().max(4000),
});

export const segmentUpdateSchema = z.object({
  name: segmentNameSchema.optional(),
  archived: z.boolean().optional(),
});

export const membersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1).catch(1),
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => v || undefined),
});

// ---------------------------------------------------------------------------
// Templates, designs, campaigns (8b)
// ---------------------------------------------------------------------------

export const WA_LANGUAGES = [
  ["en", "English"],
  ["en_US", "English (US)"],
  ["en_GB", "English (UK)"],
  ["hi", "Hindi"],
  ["bn", "Bengali"],
  ["mr", "Marathi"],
  ["gu", "Gujarati"],
  ["ta", "Tamil"],
  ["te", "Telugu"],
  ["kn", "Kannada"],
  ["ml", "Malayalam"],
  ["pa", "Punjabi"],
  ["or", "Odia"],
  ["ur", "Urdu"],
] as const;

const buttonSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("QUICK_REPLY"), text: z.string().trim().max(25) }),
  z.object({ type: z.literal("URL"), text: z.string().trim().max(25), url: z.string().trim().max(2000) }),
  z.object({ type: z.literal("PHONE_NUMBER"), text: z.string().trim().max(25), phone: z.string().trim().max(20) }),
]);

const optText = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((v) => (v && v.trim() ? v : null));

export const templateInputSchema = z.object({
  name: z.string().trim().max(512),
  language: z.string().trim().max(10),
  category: z.enum(["MARKETING", "UTILITY"]),
  headerType: z.enum(["none", "text", "image"]),
  headerText: optText(200),
  headerImageMode: z
    .enum(["static", "dynamic"])
    .nullish()
    .transform((v) => v ?? null),
  headerImageId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  designId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  body: z.string().max(2000),
  footer: optText(200),
  buttons: z.array(buttonSchema).max(12).default([]),
  examples: z
    .object({
      body: z.array(z.string().max(500)).max(50).default([]),
      header: z.string().max(200).optional(),
      url: z.string().max(500).optional(),
    })
    .default({ body: [] }),
});
export type TemplateInput = z.infer<typeof templateInputSchema>;

/** Imported (or approved) templates: only the local image choice can change. */
export const templateImageSchema = z.object({
  headerImageMode: z.enum(["static", "dynamic"]),
  headerImageId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
  designId: z
    .uuid()
    .nullish()
    .transform((v) => v ?? null),
});

export const designInputSchema = z.object({
  name: z.string().trim().min(1, "Give the design a name").max(120),
  baseImageId: z.uuid(),
  layers: z.array(z.record(z.string(), z.unknown())).max(12),
});

export const designPreviewSchema = z.object({
  baseImageId: z.uuid(),
  layers: z.array(z.record(z.string(), z.unknown())).max(12),
  fields: z.record(z.string(), z.string().max(500)).default({}),
});

const varSourceSchema = z.object({
  source: z.enum(["field", "text"]),
  value: z.string().max(1000),
  fallback: z.string().max(200).optional(),
});

export const campaignInputSchema = z.object({
  name: z.string().trim().min(1, "Give the campaign a name").max(120),
  segmentId: z.uuid("Choose a segment"),
  templateId: z.uuid("Choose an approved template"),
  mapping: z.object({
    body: z.array(varSourceSchema).max(50).default([]),
    header: varSourceSchema.optional(),
    url: varSourceSchema.optional(),
  }),
});
export type CampaignInput = z.infer<typeof campaignInputSchema>;

export const launchSchema = z.object({
  /** "now", or an ISO time (IST offset included) at least 5 minutes ahead. */
  when: z.union([z.literal("now"), z.iso.datetime({ offset: true })]),
});

export const campaignActionSchema = z.object({ action: z.enum(["pause", "resume", "cancel"]) });

// ---------------------------------------------------------------------------
// 8c: reports, replies, opt-outs
// ---------------------------------------------------------------------------

const searchText = z
  .string()
  .trim()
  .max(100)
  .optional()
  .catch(undefined)
  .transform((v) => v || undefined);
const pageNo = z.coerce.number().int().min(1).max(10_000).default(1).catch(1);

export const campaignReportQuerySchema = z.object({
  show: z.enum(REPORT_SHOW).default("all").catch("all"),
  q: searchText,
  page: pageNo,
});
export type CampaignReportQuery = z.infer<typeof campaignReportQuerySchema>;

export const repliesQuerySchema = z.object({
  show: z.enum(REPLY_SHOW).default("all").catch("all"),
  q: searchText,
  campaign: z.uuid().optional().catch(undefined),
  page: pageNo,
});

export const optOutsQuerySchema = z.object({ q: searchText, page: pageNo });

export const optOutAddSchema = z.object({
  /** Numbers as typed or pasted (one per line, or separated by commas). */
  phones: z.string().trim().min(1, "Enter at least one mobile number").max(60_000),
  note: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((v) => v || null),
});

export const optOutRemoveSchema = z.object({
  phone: z.string().trim().min(5).max(20),
  /** Why the number may be messaged again (kept in the audit log). */
  reason: z.string().trim().min(3, "Say why this number may get messages again").max(300),
});

// ---------------------------------------------------------------------------
// Milestone 9: chat
// ---------------------------------------------------------------------------

export const chatsQuerySchema = z.object({
  show: z.enum(["all", "unread", "open"]).default("all").catch("all"),
  q: searchText,
  page: pageNo,
});

const varValue = z.string().trim().min(1, "Fill in every value").max(1000);

export const chatSendSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: z.string().max(5000) }),
  z.object({
    kind: z.literal("template"),
    templateId: z.uuid("Choose a template"),
    body: z.array(varValue).max(50).default([]),
    header: varValue.optional(),
    url: varValue.optional(),
  }),
]);
