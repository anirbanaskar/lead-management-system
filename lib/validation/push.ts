import { z } from "zod";

const endpoint = z
  .url()
  .max(2048)
  .refine((v) => v.startsWith("https://"), "must be https");

/** Shape of PushSubscription.toJSON() from the browser. */
export const subscribeSchema = z.object({
  endpoint,
  keys: z.object({ p256dh: z.string().min(16).max(256), auth: z.string().min(8).max(64) }),
});

export const unsubscribeSchema = z.object({ endpoint });

export const markReadSchema = z.object({ ids: z.array(z.uuid()).max(200).optional() });
