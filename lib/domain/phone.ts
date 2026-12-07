import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

/**
 * Phone numbers are stored in E.164 (+919876543210). Default country is India.
 * Pure functions: shared by the browser (live duplicate check) and the server.
 */

export type NormalizeResult = { ok: true; e164: string } | { ok: false; reason: string };

export function normalizePhone(input: string | null | undefined, defaultCountry: CountryCode = "IN"): NormalizeResult {
  const raw = (input ?? "").trim();
  if (!raw) return { ok: false, reason: "Phone number is required." };

  const hasPlus = raw.startsWith("+") || raw.startsWith("00");
  let digits = raw.replace(/\D/g, "");
  if (raw.startsWith("00")) digits = digits.slice(2);
  if (digits.length < 6) return { ok: false, reason: "Phone number is too short." };

  let candidate: string;
  if (hasPlus) {
    candidate = `+${digits}`;
  } else if (defaultCountry === "IN") {
    // Indian habits: 09876543210, 919876543210, 0919876543210
    if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
    else if (digits.length === 13 && digits.startsWith("091")) digits = digits.slice(3);
    else if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
    candidate = digits;
  } else {
    candidate = digits;
  }

  const parsed = parsePhoneNumberFromString(candidate, hasPlus ? undefined : defaultCountry);
  const invalid = { ok: false as const, reason: "This doesn't look like a valid phone number." };
  if (!parsed || !parsed.isValid()) return invalid;
  // The compact metadata only checks length; Indian numbers (mobile 6–9, landline 2–5) never start with 0 or 1.
  if (parsed.countryCallingCode === "91" && !/^[2-9]\d{9}$/.test(parsed.nationalNumber)) return invalid;
  return { ok: true, e164: parsed.number };
}

/** Normalised value or null (for optional fields). Throws nothing. */
export function tryNormalizePhone(input: string | null | undefined): string | null {
  const r = normalizePhone(input);
  return r.ok ? r.e164 : null;
}

/**
 * Digits to search for in the stored E.164 values, from whatever the user typed:
 * "+91 98765-43210", "098765 43210", "43210". Returns null if too short to search.
 */
export function phoneSearchDigits(q: string): string | null {
  let digits = q.replace(/\D/g, "");
  if (digits.length >= 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits.length >= 3 ? digits : null;
}

/** True when the query is mostly a phone number (digits, spaces, +, -, brackets). */
export function looksLikePhone(q: string): boolean {
  const t = q.trim();
  return /^[+\d][\d\s\-()]*$/.test(t) && t.replace(/\D/g, "").length >= 3;
}

/** "+919876543210" → "+91 98765 43210". Falls back to the input. */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  if (/^\+91\d{10}$/.test(e164)) return `+91 ${e164.slice(3, 8)} ${e164.slice(8)}`;
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}

/** wa.me link: opens WhatsApp with the chat; no automation. */
export const whatsappLink = (e164: string) => `https://wa.me/${e164.replace(/\D/g, "")}`;
export const telLink = (e164: string) => `tel:${e164}`;
