/**
 * WhatsApp chat rules (pure, unit-tested).
 *
 * WhatsApp lets a business send free text only within 24 hours of the person's last message
 * (the "customer service window"). Outside it, only an approved template can be sent.
 */

export const WINDOW_HOURS = 24;
export const MAX_TEXT_LENGTH = 4096;

export interface WindowState {
  open: boolean;
  /** When free text stops being allowed (null if the person never wrote). */
  closesAt: Date | null;
}

export function replyWindow(lastInboundAt: Date | string | null | undefined, now = Date.now()): WindowState {
  if (!lastInboundAt) return { open: false, closesAt: null };
  const closesAt = new Date(new Date(lastInboundAt).getTime() + WINDOW_HOURS * 3_600_000);
  return { open: closesAt.getTime() > now, closesAt };
}

/** "5h 20m left" / "12m left" for an open window. */
export function windowLeft(closesAt: Date, now = Date.now()): string {
  const mins = Math.max(0, Math.floor((closesAt.getTime() - now) / 60_000));
  const h = Math.floor(mins / 60);
  return h > 0 ? `${h}h ${mins % 60}m left` : `${mins}m left`;
}

/** Chat URLs use the number's digits: /whatsapp/chats/919876543210. */
export const chatPath = (e164: string) => `/whatsapp/chats/${e164.replace(/\D/g, "")}`;

/** The E.164 number in a chat URL segment, or null if it isn't one. */
export function phoneFromChatParam(param: string): string | null {
  const digits = decodeURIComponent(param).replace(/^\+/, "");
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
}

/** Text as WhatsApp will accept it: trimmed, Windows line ends normalised. Null when empty or too long. */
export function cleanChatText(text: string): string | null {
  const t = text.replace(/\r\n?/g, "\n").trim();
  return t && t.length <= MAX_TEXT_LENGTH ? t : null;
}

/** What to tell the sender when Meta refuses a chat message. */
export function chatSendErrorText(code: number | undefined, fallback: string): string {
  switch (code) {
    case 131047:
    case 470:
      return "More than 24 hours have passed since they last wrote, so only a template can be sent now.";
    case 131026:
      return "Not delivered: the number may not be on WhatsApp, or hasn't accepted the latest terms.";
    case 131050:
      return "This person has stopped marketing messages from businesses.";
    case 131049:
      return "Held back by Meta: this person has had many marketing messages recently. Try later.";
    case 131051:
      return "WhatsApp can't send this kind of message.";
    case 130429:
    case 131056:
      return "Too many messages right now. Wait a minute and try again.";
    case 190:
      return "The WhatsApp access token is no longer valid. Ask the Super Admin to update it in WhatsApp → Settings.";
    case 132000:
    case 132012:
      return "The values don't fit the template's variables.";
    case 132001:
      return "Meta can't find this template any more. Sync templates and choose another.";
    default:
      return fallback || "WhatsApp refused the message.";
  }
}

/** Kind of file, for the thread ("Picture", "Document" …). */
export function mediaLabel(type: string, mime: string | null): string {
  if (type === "image" || mime?.startsWith("image/")) return type === "sticker" ? "Sticker" : "Picture";
  if (type === "video" || mime?.startsWith("video/")) return "Video";
  if (type === "audio" || mime?.startsWith("audio/")) return "Voice note";
  return "Document";
}
