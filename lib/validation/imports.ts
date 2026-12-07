import { z } from "zod";
import { isMappingTarget, REF_TARGETS } from "@/lib/domain/lead-fields";

const optUuid = z
  .union([z.uuid(), z.literal("")])
  .nullish()
  .transform((v) => (v ? v : null));

export const importConfigSchema = z.object({
  columnMapping: z.record(z.string().max(200), z.string().refine(isMappingTarget, "Unknown field")),
  valueMapping: z
    .partialRecord(z.enum(REF_TARGETS), z.record(z.string().max(200), z.union([z.uuid(), z.literal("")])))
    .default({}),
  defaults: z.object({
    centreId: optUuid,
    classId: optUuid,
    programId: optUuid,
    sourceId: optUuid,
    assignee: z.union([z.literal("auto"), z.literal("unassigned"), z.uuid()]).default("auto"),
  }),
  duplicateMode: z.enum(["skip", "update"]),
});
