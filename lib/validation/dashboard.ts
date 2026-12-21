import { z } from "zod";
import {
  defaultGrouping,
  GROUPINGS,
  RANGE_PRESETS,
  resolveRange,
  type DateRange,
  type Grouping,
  type RangePreset,
} from "@/lib/domain/date-range";
import { activeUtm, type UtmFilters } from "@/lib/domain/utm";
import { utmFilterShape } from "@/lib/validation/leads";

const csvUuids = z
  .string()
  .optional()
  .transform((v) => (v ? v.split(",").filter((s) => z.uuid().safeParse(s).success) : []));

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .catch(undefined);

/** Dashboard filters, read from the URL query string (bookmarkable). */
export const dashboardQuerySchema = z.object({
  range: z.enum(RANGE_PRESETS).default("this_month").catch("this_month"),
  from: isoDate,
  to: isoDate,
  group: z.enum(GROUPINGS).optional().catch(undefined),
  centre: csvUuids,
  class: csvUuids,
  program: csvUuids,
  source: csvUuids,
  status: csvUuids,
  stage: csvUuids,
  caller: csvUuids,
  ...utmFilterShape,
});
type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

export interface DashboardFilters {
  preset: RangePreset;
  range: DateRange;
  group: Grouping;
  /** True when the grouping came from the URL rather than the default for the range. */
  groupChosen: boolean;
  centre: string[];
  class: string[];
  program: string[];
  source: string[];
  status: string[];
  stage: string[];
  caller: string[];
  /** Exact UTM values ("-" = not set). */
  utm: UtmFilters;
}

export function toDashboardFilters(q: DashboardQuery, now: Date): DashboardFilters {
  const range = resolveRange(q.range, now, { from: q.from, to: q.to });
  return {
    preset: q.range,
    range,
    group: q.group ?? defaultGrouping(range),
    groupChosen: !!q.group,
    centre: q.centre,
    class: q.class,
    program: q.program,
    source: q.source,
    status: q.status,
    stage: q.stage,
    caller: q.caller,
    utm: {
      utm_source: q.utm_source,
      utm_medium: q.utm_medium,
      utm_campaign: q.utm_campaign,
      utm_term: q.utm_term,
      utm_content: q.utm_content,
    },
  };
}

/** Parse Next.js searchParams (string | string[]). */
export function parseDashboardFilters(sp: Record<string, string | string[] | undefined>, now: Date): DashboardFilters {
  const flat = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : v]));
  return toDashboardFilters(dashboardQuerySchema.parse(flat), now);
}

/** The URL query string for these filters (for CSV links and sharing). */
export function dashboardQueryString(f: DashboardFilters): string {
  const sp = new URLSearchParams();
  sp.set("range", f.preset);
  if (f.preset === "custom") {
    sp.set("from", f.range.from);
    sp.set("to", f.range.to);
  }
  if (f.groupChosen) sp.set("group", f.group);
  for (const k of ["centre", "class", "program", "source", "status", "stage", "caller"] as const) {
    if (f[k].length) sp.set(k, f[k].join(","));
  }
  for (const [k, v] of activeUtm(f.utm)) sp.set(k, v);
  return sp.toString();
}
