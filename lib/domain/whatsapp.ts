import { normalizePhone } from "@/lib/domain/phone";

/**
 * Pure WhatsApp helpers (no I/O): opt-out words, upload cleaning, webhook parsing.
 */

// ---------------------------------------------------------------------------
// Opt-out / opt-in
// ---------------------------------------------------------------------------

const OPT_OUT = new Set([
  "stop",
  "stop all",
  "stop promotions",
  "stop promotion",
  "stop messages",
  "unsubscribe",
  "opt out",
  "optout",
  "cancel",
  "end",
  "quit",
  "no more messages",
  "band karo",
  "बंद",
  "बंद करो",
  "বন্ধ",
  "বন্ধ করুন",
]);
const OPT_IN = new Set(["start", "subscribe", "unstop", "opt in", "optin", "resume"]);

/**
 * "out" when the whole message is an opt-out word (STOP, Unsubscribe, the "Stop promotions"
 * button …), "in" for START / Subscribe. Only whole-message matches count, so "please don't stop
 * calling" is not an opt-out.
 */
export function optIntent(text: string | null | undefined): "out" | "in" | null {
  if (!text) return null;
  const t = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s​]+/g, " ")
    .replace(/^[\s"'.!,🙏]+|[\s"'.!,🙏]+$/gu, "")
    .trim();
  if (OPT_OUT.has(t)) return "out";
  if (OPT_IN.has(t)) return "in";
  return null;
}

/** Meta's wa_id ("919876543210") → E.164. */
export const waIdToE164 = (waId: string) => `+${waId.replace(/\D/g, "")}`;

// ---------------------------------------------------------------------------
// Upload → segment members
// ---------------------------------------------------------------------------

const PHONE_HEADER =
  /^(whats ?app( number| no\.?)?|mobile( number| no\.?)?|phone( number| no\.?)?|contact( number| no\.?)?|cell|number|msisdn|wa ?number)$/i;
const PHONE_HEADER_LOOSE = /(whats ?app|mobile|phone|contact|cell|number)/i;
const NAME_HEADER = /^(full ?name|name|student( name)?|lead( name)?|customer( name)?|first ?name)$/i;

export function detectPhoneColumn(headers: string[], sample: Record<string, string>[] = []): string | null {
  const exact = headers.find((h) => PHONE_HEADER.test(h.trim()));
  if (exact) return exact;
  const loose = headers.find((h) => PHONE_HEADER_LOOSE.test(h));
  if (loose) return loose;
  // No telling header: the column where most sample values are valid phone numbers.
  let best: string | null = null;
  let bestScore = 0;
  for (const h of headers) {
    const vals = sample.map((r) => r[h]).filter(Boolean);
    if (vals.length === 0) continue;
    const ok = vals.filter((v) => normalizePhone(v).ok).length / vals.length;
    if (ok > 0.6 && ok > bestScore) {
      best = h;
      bestScore = ok;
    }
  }
  return best;
}

export function detectNameColumn(headers: string[], phoneColumn: string | null): string | null {
  return headers.find((h) => h !== phoneColumn && NAME_HEADER.test(h.trim())) ?? null;
}

export interface SegmentMemberInput {
  phone: string;
  name: string | null;
  data: Record<string, string>;
  rowNumber: number;
}

export interface InvalidRow {
  row: number;
  value: string;
  reason: string;
}

/**
 * Cleans uploaded rows: phone → E.164 (India by default), one member per number (the first row
 * wins), invalid and duplicate rows counted. The whole row is kept for message variables.
 */
export function buildSegmentMembers(
  rows: Record<string, string>[],
  rowNumbers: number[],
  phoneColumn: string,
  nameColumn: string | null,
): { members: SegmentMemberInput[]; invalid: InvalidRow[]; duplicates: number } {
  const seen = new Set<string>();
  const members: SegmentMemberInput[] = [];
  const invalid: InvalidRow[] = [];
  let duplicates = 0;
  rows.forEach((r, i) => {
    const raw = (r[phoneColumn] ?? "").trim();
    const row = rowNumbers[i] ?? i + 2;
    if (!raw) {
      invalid.push({ row, value: "", reason: "No phone number" });
      return;
    }
    const n = normalizePhone(raw);
    if (!n.ok) {
      invalid.push({ row, value: raw, reason: n.reason });
      return;
    }
    if (seen.has(n.e164)) {
      duplicates++;
      return;
    }
    seen.add(n.e164);
    const name = nameColumn ? (r[nameColumn] ?? "").trim() || null : null;
    members.push({ phone: n.e164, name: name?.slice(0, 200) ?? null, data: r, rowNumber: row });
  });
  return { members, invalid, duplicates };
}

// ---------------------------------------------------------------------------
// Webhook payload
// ---------------------------------------------------------------------------

export interface WaWebhookChange {
  field: string;
  value: Record<string, unknown>;
  wabaId: string | null;
}

/** Flattens `entry[].changes[]` of a whatsapp_business_account webhook. */
export function webhookChanges(body: unknown): WaWebhookChange[] {
  const b = body as { object?: string; entry?: { id?: string; changes?: { field?: string; value?: unknown }[] }[] };
  if (b?.object !== "whatsapp_business_account" || !Array.isArray(b.entry)) return [];
  const out: WaWebhookChange[] = [];
  for (const e of b.entry) {
    for (const c of e.changes ?? []) {
      if (typeof c.field === "string" && c.value && typeof c.value === "object") {
        out.push({ field: c.field, value: c.value as Record<string, unknown>, wabaId: e.id ?? null });
      }
    }
  }
  return out;
}

export interface WaInboundMessage {
  wamid: string;
  phone: string;
  profileName: string | null;
  type: string;
  body: string | null;
  payload: string | null;
  contextWamid: string | null;
  receivedAt: Date;
  /** A picture / document / voice note / video / sticker: Meta's media id (downloaded on demand). */
  media?: { id: string; mime: string | null; name: string | null } | null;
}

export interface WaStatusUpdate {
  wamid: string;
  status: string; // sent | delivered | read | failed | deleted …
  phone: string;
  at: Date;
  errorCode: number | null;
  errorText: string | null;
  billable: boolean | null;
  category: string | null;
}

interface RawMessage {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: { button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
  image?: RawMedia;
  document?: RawMedia;
  audio?: RawMedia;
  video?: RawMedia;
  sticker?: RawMedia;
  context?: { id?: string };
}

interface RawMedia {
  id?: string;
  mime_type?: string;
  caption?: string;
  filename?: string;
}

interface RawStatus {
  id?: string;
  status?: string;
  timestamp?: string;
  recipient_id?: string;
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
  pricing?: { billable?: boolean; category?: string };
}

const fromUnix = (ts: string | undefined) => (ts && /^\d+$/.test(ts) ? new Date(Number(ts) * 1000) : new Date());

function mediaOf(m: RawMessage): WaInboundMessage["media"] {
  const raw = m.image ?? m.document ?? m.audio ?? m.video ?? m.sticker;
  if (!raw?.id) return null;
  return { id: raw.id, mime: raw.mime_type ?? null, name: raw.filename?.slice(0, 200) ?? null };
}

/** A `messages` change: the number it was for, people's messages, and delivery statuses. */
export function parseMessagesChange(value: Record<string, unknown>): {
  phoneNumberId: string | null;
  messages: WaInboundMessage[];
  statuses: WaStatusUpdate[];
} {
  const meta = value.metadata as { phone_number_id?: string } | undefined;
  const contacts = (value.contacts as { wa_id?: string; profile?: { name?: string } }[] | undefined) ?? [];
  const names = new Map(contacts.map((c) => [c.wa_id ?? "", c.profile?.name ?? null]));

  const messages: WaInboundMessage[] = [];
  for (const m of (value.messages as RawMessage[] | undefined) ?? []) {
    if (!m.id || !m.from) continue;
    const reply = m.interactive?.button_reply ?? m.interactive?.list_reply;
    const body =
      m.text?.body ??
      m.button?.text ??
      reply?.title ??
      m.image?.caption ??
      m.document?.caption ??
      m.video?.caption ??
      null;
    messages.push({
      wamid: m.id,
      phone: waIdToE164(m.from),
      profileName: names.get(m.from) ?? null,
      type: m.type ?? "unknown",
      body: body ? body.slice(0, 4000) : null,
      payload: m.button?.payload ?? reply?.id ?? null,
      contextWamid: m.context?.id ?? null,
      receivedAt: fromUnix(m.timestamp),
      media: mediaOf(m),
    });
  }

  const statuses: WaStatusUpdate[] = [];
  for (const s of (value.statuses as RawStatus[] | undefined) ?? []) {
    if (!s.id || !s.status) continue;
    const e = s.errors?.[0];
    statuses.push({
      wamid: s.id,
      status: s.status,
      phone: s.recipient_id ? waIdToE164(s.recipient_id) : "",
      at: fromUnix(s.timestamp),
      errorCode: e?.code ?? null,
      errorText: e ? [e.title, e.error_data?.details ?? e.message].filter(Boolean).join(": ") : null,
      billable: s.pricing?.billable ?? null,
      category: s.pricing?.category ?? null,
    });
  }
  return { phoneNumberId: meta?.phone_number_id ?? null, messages, statuses };
}

/** Which bucket a webhook change is stored under. */
export function changeKind(field: string): "message" | "template" | "quality" | "other" {
  if (field === "messages") return "message";
  if (field.startsWith("message_template")) return "template";
  if (field === "phone_number_quality_update" || field === "account_update") return "quality";
  return "other";
}
