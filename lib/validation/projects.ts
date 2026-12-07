import { z } from "zod";
import { createUserSchema } from "@/lib/validation/users";

const name = z.string().trim().min(1, "Enter a name").max(120);

export const createProjectSchema = z.object({
  name,
  /** The client's first Admin (they add the rest of their team themselves). */
  admin: createUserSchema.pick({ name: true, email: true, phone: true, password: true }),
});

export const updateProjectSchema = z
  .object({ name: name.optional(), isActive: z.boolean().optional() })
  .refine((v) => v.name !== undefined || v.isActive !== undefined, "Nothing to change");

export const switchProjectSchema = z.object({ projectId: z.uuid().nullable() });
