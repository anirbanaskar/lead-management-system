/** Filters and labels for WhatsApp campaign reports and the replies inbox (pure; shared by server and UI). */

export const REPORT_SHOW = [
  "all",
  "delivered",
  "read",
  "unread",
  "not_delivered",
  "failed",
  "replied",
  "opted_out",
  "skipped",
  "waiting",
  "cancelled",
] as const;
export type ReportShow = (typeof REPORT_SHOW)[number];

export const REPORT_SHOW_LABEL: Record<ReportShow, string> = {
  all: "Everyone",
  delivered: "Delivered",
  read: "Read",
  unread: "Delivered, not read",
  not_delivered: "Sent, not delivered yet",
  failed: "Failed",
  replied: "Replied",
  opted_out: "Opted out",
  skipped: "Skipped",
  waiting: "Waiting",
  cancelled: "Cancelled",
};

export const REPLY_SHOW = ["all", "campaign", "buttons", "opt_outs"] as const;
export type ReplyShow = (typeof REPLY_SHOW)[number];

export const REPLY_SHOW_LABEL: Record<ReplyShow, string> = {
  all: "All messages",
  campaign: "Replies to campaigns",
  buttons: "Button taps",
  opt_outs: "Opt-outs / opt-ins",
};

/** Why a recipient was skipped, in words. */
export function skipReasonText(reason: string | null): string {
  if (reason === "opted_out") return "On the opt-out list";
  return reason ? reason.replace(/_/g, " ") : "Skipped";
}

/** What a person's message was, for lists: the text, the button they tapped, or the kind of media. */
export function inboundText(type: string, body: string | null): string {
  if (body) return body;
  const kinds: Record<string, string> = {
    image: "a picture",
    video: "a video",
    audio: "a voice note",
    document: "a document",
    sticker: "a sticker",
    location: "a location",
    contacts: "a contact",
    reaction: "a reaction",
  };
  return `(sent ${kinds[type] ?? "a message"})`;
}

/**
 * Splits pasted numbers (new lines, commas, semicolons, tabs) into distinct entries, keeping
 * order. Spaces inside a number ("+91 98765 43210") stay part of it.
 */
export function splitPhoneList(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\n,;\t]+/)) {
    const v = raw.trim();
    if (v && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}
