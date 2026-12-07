import { z } from "zod";
import { TAXONOMIES, type TaxonomyKind } from "@/lib/taxonomy";

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #22c55e");
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

/** Field validators for `kind`, built from its definitions in lib/taxonomy.ts. */
function shapeFor(kind: TaxonomyKind): Record<string, z.ZodType> {
  const shape: Record<string, z.ZodType> = {};
  for (const f of TAXONOMIES[kind].fields) {
    switch (f.type) {
      case "text":
        shape[f.key] = f.required
          ? z
              .string()
              .trim()
              .min(1, `${f.label} is required`)
              .max(f.max ?? 200)
          : optionalText(f.max ?? 200);
        break;
      case "color":
        shape[f.key] = hex;
        break;
      case "boolean":
        shape[f.key] = z.boolean();
        break;
      case "select":
        shape[f.key] = z.enum(f.options.map((o) => o.value) as [string, ...string[]]);
        break;
      case "stage-ref":
        shape[f.key] = z
          .uuid()
          .nullish()
          .transform((v) => v ?? null);
        break;
    }
  }
  return shape;
}

const followUpVsTerminal = (v: Record<string, unknown>, ctx: z.RefinementCtx) => {
  if (v.requiresFollowUp === true && v.isTerminal === true) {
    ctx.addIssue({
      code: "custom",
      path: ["isTerminal"],
      message: "A status can't both need a follow-up and close the lead.",
    });
  }
};

export function taxonomyCreateSchema(kind: TaxonomyKind) {
  const shape = shapeFor(kind);
  // Booleans default to false on create.
  for (const f of TAXONOMIES[kind].fields) if (f.type === "boolean") shape[f.key] = z.boolean().default(false);
  return z.object(shape).superRefine(followUpVsTerminal);
}

/** Partial update: any subset of fields, plus isActive. */
export function taxonomyUpdateSchema(kind: TaxonomyKind) {
  return z
    .object(shapeFor(kind))
    .partial()
    .extend({ isActive: z.boolean().optional() })
    .superRefine(followUpVsTerminal)
    .refine((v) => Object.keys(v).length > 0, "Nothing to update.");
}

export const reorderSchema = z.object({ ids: z.array(z.uuid()).min(1).max(500) });
