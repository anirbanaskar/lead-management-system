import type { DateRange } from "@/lib/domain/date-range";
import { activeUtm, type UtmFilters } from "@/lib/domain/utm";

/**
 * Builds the /leads URL behind every dashboard number, so a click opens the leads that make it up.
 * Pure and client-safe. Mirrors the filter semantics in lib/db/queries/dashboard.ts.
 */

export interface LinkFilters {
  range: DateRange;
  centre: string[];
  class: string[];
  program: string[];
  source: string[];
  status: string[];
  stage: string[];
  caller: string[];
  utm: UtmFilters;
}

export type Drill =
  /** Leads created in the range. */
  | { kind: "created"; range?: DateRange }
  /** Leads with a call (or connected call) in the range. */
  | { kind: "called" | "connected"; range?: DateRange; by?: string[]; status?: string[] }
  /** Leads that entered one of `stages`: in the range, or (cohort) ever, among leads created in the range. */
  | { kind: "entered"; stages: string[]; range?: DateRange; cohort?: boolean }
  /** Current state, no dates (follow-up health). */
  | { kind: "now" };

type Extra = Record<string, string | string[] | null | undefined>;

export function leadsHref(f: LinkFilters, drill: Drill, extra: Extra = {}): string {
  const sp = new URLSearchParams();
  const set = (k: string, v: string | string[] | undefined | null) => {
    const s = Array.isArray(v) ? v.join(",") : v;
    if (s) sp.set(k, s);
    else sp.delete(k);
  };
  set("centre", f.centre);
  set("class", f.class);
  set("program", f.program);
  set("source", f.source);
  set("stage", f.stage);
  for (const [k, v] of activeUtm(f.utm)) set(k, v);

  const leadSide = () => {
    set("owner", f.caller);
    set("status", f.status);
  };
  switch (drill.kind) {
    case "created": {
      const r = drill.range ?? f.range;
      set("from", r.from);
      set("to", r.to);
      leadSide();
      break;
    }
    case "called":
    case "connected": {
      const r = drill.range ?? f.range;
      set("ev", drill.kind);
      set("evFrom", r.from);
      set("evTo", r.to);
      set("evBy", drill.by ?? f.caller);
      set("evStatus", drill.status ?? f.status);
      break;
    }
    case "entered": {
      const r = drill.range ?? f.range;
      set("ev", "entered");
      set("evStage", drill.stages);
      if (drill.cohort) {
        set("from", r.from);
        set("to", r.to);
      } else {
        set("evFrom", r.from);
        set("evTo", r.to);
      }
      leadSide();
      break;
    }
    case "now":
      leadSide();
      break;
  }
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined) set(k, v);
  }
  const qs = sp.toString();
  return qs ? `/leads?${qs}` : "/leads";
}
