import { z } from "zod";

const optUuid = z
  .union([z.uuid(), z.literal("")])
  .nullish()
  .transform((v) => v || null);

export const ruleSchema = z
  .object({
    name: z.string().trim().min(2, "Give the rule a name").max(120),
    centreId: optUuid,
    programId: optUuid,
    sourceId: optUuid,
    priority: z.number().int().min(1).max(1000).default(100),
    isActive: z.boolean().default(true),
    memberIds: z.array(z.uuid()).min(1, "Pick at least one Caller").max(100),
  })
  .refine((r) => r.centreId || r.programId || r.sourceId, {
    message: "Pick at least one condition (centre, program or source).",
    path: ["centreId"],
  });
export type RuleBody = z.infer<typeof ruleSchema>;
