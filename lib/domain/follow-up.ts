import { addDays, addMinutes } from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

/** Follow-up times are chosen and shown in IST, whatever the device's own time zone. */
const IST = "Asia/Kolkata";

/** The instant for `hh:mm` IST on the IST calendar day `dayOffset` days after `now`. */
export function istAt(now: Date, dayOffset: number, hour: number, minute = 0): Date {
  const day = formatInTimeZone(addDays(now, dayOffset), IST, "yyyy-MM-dd");
  return fromZonedTime(`${day} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`, IST);
}

/** Round up to the next 5 minutes (nicer than 14:37). */
const roundUp5 = (d: Date) => {
  const ms = 5 * 60_000;
  return new Date(Math.ceil(d.getTime() / ms) * ms);
};

export interface FollowUpPreset {
  key: string;
  label: string;
  at: Date;
}

/** Quick chips: +2h, This evening 6 pm, Tomorrow 11 am, +3 days, +1 week (11 am IST). */
export function followUpPresets(now: Date): FollowUpPreset[] {
  const out: FollowUpPreset[] = [{ key: "2h", label: "+2 hours", at: roundUp5(addMinutes(now, 120)) }];
  const evening = istAt(now, 0, 18);
  if (evening.getTime() - now.getTime() >= 30 * 60_000)
    out.push({ key: "evening", label: "This evening 6 pm", at: evening });
  out.push({ key: "tomorrow", label: "Tomorrow 11 am", at: istAt(now, 1, 11) });
  out.push({ key: "3d", label: "+3 days", at: istAt(now, 3, 11) });
  out.push({ key: "1w", label: "+1 week", at: istAt(now, 7, 11) });
  return out;
}

/** Value for <input type="datetime-local"> showing `d` in IST: "2026-11-29T18:00". */
export function toIstInputValue(d: Date): string {
  return formatInTimeZone(d, IST, "yyyy-MM-dd'T'HH:mm");
}

/** Parse a datetime-local value as IST. Returns null for empty/invalid input. */
export function fromIstInputValue(v: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const d = fromZonedTime(`${v.replace("T", " ")}:00`, IST);
  return Number.isNaN(d.getTime()) ? null : d;
}
