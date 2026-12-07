import { z } from "zod";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/password-rules";
import { normalizePhone } from "@/lib/domain/phone";

const password = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `At least ${PASSWORD_MIN_LENGTH} characters`)
  .max(200)
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), "Use letters and at least one number");

const phone = z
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

export const createUserSchema = z.object({
  name: z.string().trim().min(2, "Enter a name").max(120),
  email: z
    .email("Enter a valid email")
    .max(254)
    .transform((v) => v.toLowerCase()),
  phone,
  role: z.enum(["admin", "caller"]),
  password,
  centreIds: z.array(z.uuid()).max(100).default([]),
});

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    email: z
      .email("Enter a valid email")
      .max(254)
      .transform((v) => v.toLowerCase()),
    phone,
    centreIds: z.array(z.uuid()).max(100),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update.");

export const setPasswordSchema = z.object({ password });

export const deactivateSchema = z.object({
  reassign: z
    .discriminatedUnion("mode", [
      z.object({ mode: z.literal("user"), userId: z.uuid() }),
      z.object({ mode: z.literal("round_robin") }),
    ])
    .optional(),
});
