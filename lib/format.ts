import { formatDistanceStrict, formatDistanceToNowStrict } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";

/** Every date shown to users is in IST, whatever the device's time zone. */
export const IST = "Asia/Kolkata";

type D = Date | string | number | null | undefined;
const toDate = (d: D) => (d === null || d === undefined ? null : new Date(d));

/** "28 Nov 2026, 4:05 pm" */
export function fmtDateTime(d: D): string {
  const v = toDate(d);
  return v ? formatInTimeZone(v, IST, "d MMM yyyy, h:mm a").replace("AM", "am").replace("PM", "pm") : "—";
}

/** "28 Nov 2026" */
export function fmtDate(d: D): string {
  const v = toDate(d);
  return v ? formatInTimeZone(v, IST, "d MMM yyyy") : "—";
}

/**
 * "3h ago", "in 2d". In Client Components pass the server's `now` (a number) so the
 * server-rendered HTML and the browser agree (otherwise a minute boundary causes a
 * hydration mismatch).
 */
export function fmtRelative(d: D, now?: number): string {
  const v = toDate(d);
  if (!v) return "—";
  const s = (
    now === undefined
      ? formatDistanceToNowStrict(v, { addSuffix: true })
      : formatDistanceStrict(v, now, { addSuffix: true })
  )
    .replace(/ seconds?/, "s")
    .replace(/ minutes?/, "m")
    .replace(/ hours?/, "h")
    .replace(/ days?/, "d")
    .replace(/ months?/, "mo")
    .replace(/ years?/, "y");
  return s === "0s ago" ? "just now" : s;
}

/** Today in IST as YYYY-MM-DD (for date inputs and filters). */
export function istToday(): string {
  return formatInTimeZone(new Date(), IST, "yyyy-MM-dd");
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
