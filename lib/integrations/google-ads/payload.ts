import { z } from "zod";

/**
 * Google Ads lead form webhook body. Google sends one lead per POST:
 *   { lead_id, api_version, form_id, campaign_id, google_key, is_test, gcl_id, adgroup_id, creative_id,
 *     user_column_data: [{ column_id: "FULL_NAME", column_name: "Full Name", string_value: "..." }, ...] }
 * Ids may be numbers or strings depending on the API version, so both are accepted.
 */
const id = z.union([z.string(), z.number()]).nullish();

export const googleLeadSchema = z
  .object({
    lead_id: z.string().max(200).nullish(),
    api_version: z.string().max(20).nullish(),
    form_id: id,
    campaign_id: id,
    adgroup_id: id,
    creative_id: id,
    gcl_id: z.string().max(500).nullish(),
    google_key: z.string().max(500),
    is_test: z.boolean().nullish(),
    lead_submit_time: z.string().max(100).nullish(),
    user_column_data: z
      .array(
        z.object({
          column_id: z.string().max(200).nullish(),
          column_name: z.string().max(300).nullish(),
          string_value: z.string().max(5000).nullish(),
        }),
      )
      .max(200)
      .default([]),
  })
  .loose();

export type GoogleLeadPayload = z.infer<typeof googleLeadSchema>;

/** user_column_data → { column_id: value }. Custom questions without an id use their name. */
export function googleRecord(body: Pick<GoogleLeadPayload, "user_column_data">): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of body.user_column_data ?? []) {
    const key = c.column_id || c.column_name;
    if (key) out[key] = c.string_value ?? "";
  }
  return out;
}

export function googleFields(body: Pick<GoogleLeadPayload, "user_column_data">) {
  return (body.user_column_data ?? [])
    .filter((c) => c.column_id || c.column_name)
    .map((c) => ({
      key: (c.column_id || c.column_name)!,
      label: c.column_name ?? null,
      sample: c.string_value ?? null,
    }));
}
