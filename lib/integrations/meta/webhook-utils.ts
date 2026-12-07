import { createHmac, timingSafeEqual } from "node:crypto";

export interface MetaFieldData {
  name: string;
  values: string[];
}

/** X-Hub-Signature-256: "sha256=<hex hmac of the raw body with the app secret>". */
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  const given = Buffer.from(header.slice(7), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** field_data → { field name: "answer" } (multi-select answers joined with ", "). */
export function fieldDataToRecord(fieldData: MetaFieldData[]): Record<string, string> {
  return Object.fromEntries(fieldData.map((f) => [f.name, (f.values ?? []).join(", ")]));
}
