import { formatInTimeZone } from "date-fns-tz";

/**
 * Dashboard date maths. Pure and client-safe. Every date here is an IST calendar day written
 * "YYYY-MM-DD"; ranges are inclusive on both ends. Weeks start on Monday (same as Postgres
 * `date_trunc('week', …)`), so the JS buckets line up with the SQL ones.
 */

const IST = "Asia/Kolkata";
const DAY = 86_400_000;

export const RANGE_PRESETS = [
  "today",
  "yesterday",
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "last_30",
  "last_90",
  "custom",
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export const PRESET_LABEL: Record<RangePreset, string> = {
  today: "Today",
  yesterday: "Yesterday",
  this_week: "This week",
  last_week: "Last week",
  this_month: "This month",
  last_month: "Last month",
  last_30: "Last 30 days",
  last_90: "Last 90 days",
  custom: "Custom range",
};

export const GROUPINGS = ["day", "week", "month"] as const;
export type Grouping = (typeof GROUPINGS)[number];

export interface DateRange {
  from: string;
  to: string;
}

/** Longest custom range accepted (keeps the queries and the charts sane). */
export const MAX_RANGE_DAYS = 3 * 366;

// --- tiny date-string helpers (UTC-midnight Dates, so no DST / device time zone surprises) ---

const toUtc = (d: string) => new Date(`${d}T00:00:00Z`);
const fromUtc = (d: Date) => d.toISOString().slice(0, 10);

export const isIsoDate = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && fromUtc(toUtc(s)) === s;

export function addDaysIso(d: string, n: number): string {
  return fromUtc(new Date(toUtc(d).getTime() + n * DAY));
}

/** Whole days from a to b (b - a). */
export function diffDays(a: string, b: string): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / DAY);
}

export const rangeDays = (r: DateRange) => diffDays(r.from, r.to) + 1;

/** Monday of the week containing d. */
export function startOfWeekIso(d: string): string {
  const dow = toUtc(d).getUTCDay(); // 0 = Sunday
  return addDaysIso(d, -((dow + 6) % 7));
}

export const startOfMonthIso = (d: string) => `${d.slice(0, 8)}01`;

function daysInMonth(year: number, month0: number): number {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}

/** Same day-of-month `n` months away, clamped to that month's length (31 Mar − 1 → 28/29 Feb). */
export function addMonthsIso(d: string, n: number): string {
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7)) - 1 + n;
  const year = y + Math.floor(m / 12);
  const month0 = ((m % 12) + 12) % 12;
  const day = Math.min(Number(d.slice(8, 10)), daysInMonth(year, month0));
  return fromUtc(new Date(Date.UTC(year, month0, day)));
}

const endOfMonthIso = (d: string) => addDaysIso(addMonthsIso(startOfMonthIso(d), 1), -1);

/** Today's IST calendar date. */
export const istToday = (now: Date) => formatInTimeZone(now, IST, "yyyy-MM-dd");

/** The range a preset means on `now` (IST). `custom` falls back to the last 30 days when its dates are bad. */
export function resolveRange(preset: RangePreset, now: Date, custom?: Partial<DateRange>): DateRange {
  const today = istToday(now);
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const y = addDaysIso(today, -1);
      return { from: y, to: y };
    }
    case "this_week":
      return { from: startOfWeekIso(today), to: today };
    case "last_week": {
      const mon = addDaysIso(startOfWeekIso(today), -7);
      return { from: mon, to: addDaysIso(mon, 6) };
    }
    case "this_month":
      return { from: startOfMonthIso(today), to: today };
    case "last_month": {
      const first = addMonthsIso(startOfMonthIso(today), -1);
      return { from: first, to: endOfMonthIso(first) };
    }
    case "last_90":
      return { from: addDaysIso(today, -89), to: today };
    case "custom": {
      const { from, to } = custom ?? {};
      if (isIsoDate(from) && isIsoDate(to)) {
        const [a, b] = from <= to ? [from, to] : [to, from];
        // Clamp absurd ranges from the URL rather than failing.
        return diffDays(a, b) + 1 > MAX_RANGE_DAYS
          ? { from: addDaysIso(b, -(MAX_RANGE_DAYS - 1)), to: b }
          : { from: a, to: b };
      }
      return { from: addDaysIso(today, -29), to: today };
    }
    case "last_30":
    default:
      return { from: addDaysIso(today, -29), to: today };
  }
}

/**
 * The "previous equivalent period" for % change:
 * - a range inside one calendar month starting on the 1st (This month, Last month, 1–15 Nov)
 *   → the same days of the previous month (clamped: 1–31 Mar → 1–28 Feb);
 * - a range of up to 7 days starting on a Monday (This week, Last week) → the same days a week earlier;
 * - anything else → the same number of days immediately before.
 */
export function previousRange(r: DateRange): DateRange {
  if (r.from.endsWith("-01") && r.from.slice(0, 7) === r.to.slice(0, 7)) {
    const from = addMonthsIso(r.from, -1);
    const isWholeMonth = r.to === endOfMonthIso(r.to);
    return { from, to: isWholeMonth ? endOfMonthIso(from) : addMonthsIso(r.to, -1) };
  }
  const days = rangeDays(r);
  if (days <= 7 && startOfWeekIso(r.from) === r.from) {
    return { from: addDaysIso(r.from, -7), to: addDaysIso(r.to, -7) };
  }
  return { from: addDaysIso(r.from, -days), to: addDaysIso(r.from, -1) };
}

/** Sensible default grouping for a range length. */
export function defaultGrouping(r: DateRange): Grouping {
  const days = rangeDays(r);
  if (days <= 31) return "day";
  if (days <= 182) return "week";
  return "month";
}

/** Start of the bucket containing d. */
export function bucketStart(d: string, g: Grouping): string {
  if (g === "week") return startOfWeekIso(d);
  if (g === "month") return startOfMonthIso(d);
  return d;
}

export interface Bucket {
  /** Bucket start date (matches the SQL `date_trunc` value). */
  key: string;
  /** Part of the bucket that falls inside the range (first/last buckets can be partial). */
  from: string;
  to: string;
  label: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;

export function bucketLabel(key: string, g: Grouping, multiYear = false): string {
  if (g === "month") return `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
  const s = short(key);
  return multiYear ? `${s} ${key.slice(2, 4)}` : s;
}

/** Every bucket overlapping the range, in order (for zero-filling charts and tables). */
export function bucketsFor(r: DateRange, g: Grouping): Bucket[] {
  const multiYear = r.from.slice(0, 4) !== r.to.slice(0, 4);
  const out: Bucket[] = [];
  let key = bucketStart(r.from, g);
  for (let i = 0; i < 2000 && key <= r.to; i++) {
    const next = g === "day" ? addDaysIso(key, 1) : g === "week" ? addDaysIso(key, 7) : addMonthsIso(key, 1);
    const end = addDaysIso(next, -1);
    out.push({
      key,
      from: key < r.from ? r.from : key,
      to: end > r.to ? r.to : end,
      label: bucketLabel(key, g, multiYear),
    });
    key = next;
  }
  return out;
}

/** "1–30 Nov 2026", "28 Oct – 3 Nov 2026", "5 Nov 2026". */
export function formatRange(r: DateRange): string {
  const [fy, ty] = [r.from.slice(0, 4), r.to.slice(0, 4)];
  if (r.from === r.to) return `${short(r.from)} ${fy}`;
  if (fy !== ty) return `${short(r.from)} ${fy} – ${short(r.to)} ${ty}`;
  if (r.from.slice(0, 7) === r.to.slice(0, 7)) return `${Number(r.from.slice(8, 10))}–${short(r.to)} ${ty}`;
  return `${short(r.from)} – ${short(r.to)} ${ty}`;
}

/** % change, or null when there is nothing to compare against. */
export function pctChange(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null;
  return ((current - previous) / previous) * 100;
}
