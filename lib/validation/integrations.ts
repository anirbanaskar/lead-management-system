import { z } from "zod";
import { isMappingTarget, REF_TARGETS } from "@/lib/domain/lead-fields";

const optUuid = z
  .union([z.uuid(), z.literal("")])
  .nullish()
  .transform((v) => (v ? v : null));

export const connectPageSchema = z.object({
  pageId: z
    .string()
    .trim()
    .regex(/^\d{5,30}$/, "Page ID is the number in the Page's About → Page transparency"),
  accessToken: z.string().trim().min(20, "Paste the Page access token").max(1000),
});

export const pagePatchSchema = z.object({ isActive: z.boolean() });

export const createGoogleFormSchema = z.object({
  formName: z.string().trim().min(2).max(200),
  externalFormId: z
    .string()
    .trim()
    .max(100)
    .nullish()
    .transform((v) => v || null),
});

export const formPatchSchema = z
  .object({
    formName: z.string().trim().min(1).max(200),
    defaultCentreId: optUuid,
    defaultProgramId: optUuid,
    defaultClassId: optUuid,
    defaultSourceId: optUuid,
    defaultAssigneeId: optUuid,
    fieldMapping: z.record(z.string().max(300), z.string().refine(isMappingTarget, "Unknown field")),
    valueMapping: z.partialRecord(
      z.enum(REF_TARGETS),
      z.record(z.string().max(200), z.union([z.uuid(), z.literal("")])),
    ),
    isActive: z.boolean(),
  })
  .partial();

export const backfillSchema = z.object({ days: z.number().int().min(1).max(90) });
