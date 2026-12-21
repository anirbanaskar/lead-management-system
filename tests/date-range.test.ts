import { describe, expect, it } from "vitest";
import { leadsHref, type LinkFilters } from "@/lib/domain/dashboard-links";
import {
  addMonthsIso,
  bucketsFor,
  defaultGrouping,
  formatRange,
  istToday,
  pctChange,
  previousRange,
  resolveRange,
  startOfWeekIso,
} from "@/lib/domain/date-range";
import { dashboardQuerySchema, toDashboardFilters } from "@/lib/validation/dashboard";

// Wed 2 Dec 2026, 01:30 IST = Tue 1 Dec 2026, 20:00 UTC — the IST date is already the 2nd.
const NOW = new Date("2026-12-01T20:00:00Z");

describe("IST dates", () => {
  it("uses the Indian calendar day, not UTC", () => {
    expect(istToday(NOW)).toBe("2026-12-02");
    expect(istToday(new Date("2026-12-01T18:29:59Z"))).toBe("2026-12-01");
    expect(istToday(new Date("2026-12-01T18:30:00Z"))).toBe("2026-12-02");
  });

  it("weeks start on Monday", () => {
    expect(startOfWeekIso("2026-12-02")).toBe("2026-11-30"); // Wed → Mon
    expect(startOfWeekIso("2026-11-30")).toBe("2026-11-30"); // Mon
    expect(startOfWeekIso("2026-12-06")).toBe("2026-11-30"); // Sun belongs to the week before
    expect(startOfWeekIso("2027-01-01")).toBe("2026-12-28"); // across a year end
  });

  it("clamps month arithmetic", () => {
    expect(addMonthsIso("2026-03-31", -1)).toBe("2026-02-28");
    expect(addMonthsIso("2028-03-31", -1)).toBe("2028-02-29");
    expect(addMonthsIso("2026-01-15", -1)).toBe("2025-12-15");
  });
});

describe("resolveRange", () => {
  it("resolves every preset on IST", () => {
    expect(resolveRange("today", NOW)).toEqual({ from: "2026-12-02", to: "2026-12-02" });
    expect(resolveRange("yesterday", NOW)).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(resolveRange("this_week", NOW)).toEqual({ from: "2026-11-30", to: "2026-12-02" });
    expect(resolveRange("last_week", NOW)).toEqual({ from: "2026-11-23", to: "2026-11-29" });
    expect(resolveRange("this_month", NOW)).toEqual({ from: "2026-12-01", to: "2026-12-02" });
    expect(resolveRange("last_month", NOW)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(resolveRange("last_30", NOW)).toEqual({ from: "2026-11-03", to: "2026-12-02" });
    expect(resolveRange("last_90", NOW)).toEqual({ from: "2026-09-04", to: "2026-12-02" });
  });

  it("accepts custom ranges, swapping reversed dates and rejecting bad ones", () => {
    expect(resolveRange("custom", NOW, { from: "2026-10-01", to: "2026-10-15" })).toEqual({
      from: "2026-10-01",
      to: "2026-10-15",
    });
    expect(resolveRange("custom", NOW, { from: "2026-10-15", to: "2026-10-01" })).toEqual({
      from: "2026-10-01",
      to: "2026-10-15",
    });
    expect(resolveRange("custom", NOW, { from: "2026-02-30", to: "2026-03-01" })).toEqual(resolveRange("last_30", NOW));
  });
});

describe("previousRange", () => {
  it("compares this month with the same days of last month", () => {
    expect(previousRange({ from: "2026-12-01", to: "2026-12-02" })).toEqual({ from: "2026-11-01", to: "2026-11-02" });
    expect(previousRange({ from: "2026-03-01", to: "2026-03-31" })).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(previousRange({ from: "2026-11-01", to: "2026-11-30" })).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    // Mid-month day 31 has no twin in a 30-day month
    expect(previousRange({ from: "2026-05-01", to: "2026-05-30" })).toEqual({ from: "2026-04-01", to: "2026-04-30" });
  });

  it("compares weeks with the same weekdays a week earlier", () => {
    expect(previousRange({ from: "2026-11-30", to: "2026-12-02" })).toEqual({ from: "2026-11-23", to: "2026-11-25" });
    expect(previousRange({ from: "2026-11-23", to: "2026-11-29" })).toEqual({ from: "2026-11-16", to: "2026-11-22" });
  });

  it("shifts other ranges back by their own length", () => {
    expect(previousRange({ from: "2026-12-02", to: "2026-12-02" })).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(previousRange({ from: "2026-11-03", to: "2026-12-02" })).toEqual({ from: "2026-10-04", to: "2026-11-02" });
  });
});

describe("buckets", () => {
  it("groups by Monday weeks with partial first and last weeks", () => {
    const b = bucketsFor({ from: "2026-11-01", to: "2026-11-30" }, "week");
    expect(b.map((x) => x.key)).toEqual([
      "2026-10-26",
      "2026-11-02",
      "2026-11-09",
      "2026-11-16",
      "2026-11-23",
      "2026-11-30",
    ]);
    expect(b[0]).toMatchObject({ from: "2026-11-01", to: "2026-11-01" });
    expect(b[5]).toMatchObject({ from: "2026-11-30", to: "2026-11-30" });
    expect(b[1]).toMatchObject({ from: "2026-11-02", to: "2026-11-08", label: "2 Nov" });
  });

  it("groups by day and month", () => {
    expect(bucketsFor({ from: "2026-11-29", to: "2026-12-02" }, "day").map((x) => x.key)).toEqual([
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
    ]);
    const m = bucketsFor({ from: "2026-10-15", to: "2027-01-10" }, "month");
    expect(m.map((x) => x.label)).toEqual(["Oct 2026", "Nov 2026", "Dec 2026", "Jan 2027"]);
    expect(m[0].from).toBe("2026-10-15");
    expect(m[3].to).toBe("2027-01-10");
  });

  it("picks a default grouping from the range length", () => {
    expect(defaultGrouping({ from: "2026-11-01", to: "2026-11-30" })).toBe("day");
    expect(defaultGrouping({ from: "2026-09-04", to: "2026-12-02" })).toBe("week");
    expect(defaultGrouping({ from: "2025-12-01", to: "2026-12-01" })).toBe("month");
  });
});

describe("formatting helpers", () => {
  it("formats ranges", () => {
    expect(formatRange({ from: "2026-11-01", to: "2026-11-30" })).toBe("1–30 Nov 2026");
    expect(formatRange({ from: "2026-10-28", to: "2026-11-03" })).toBe("28 Oct – 3 Nov 2026");
    expect(formatRange({ from: "2026-12-02", to: "2026-12-02" })).toBe("2 Dec 2026");
  });

  it("computes % change only when there is a base", () => {
    expect(pctChange(15, 10)).toBe(50);
    expect(pctChange(5, 0)).toBeNull();
  });
});

describe("dashboard filters from the URL", () => {
  it("defaults to this month and drops junk", () => {
    const f = toDashboardFilters(dashboardQuerySchema.parse({ range: "nope", centre: "x,123", group: "year" }), NOW);
    expect(f.preset).toBe("this_month");
    expect(f.range).toEqual({ from: "2026-12-01", to: "2026-12-02" });
    expect(f.group).toBe("day");
    expect(f.centre).toEqual([]);
  });
});

describe("leadsHref", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const base: LinkFilters = {
    range: { from: "2026-11-01", to: "2026-11-30" },
    centre: [id],
    class: [],
    program: [],
    source: [],
    status: [],
    stage: [],
    caller: [id],
    utm: {},
  };
  const parse = (href: string) => Object.fromEntries(new URL(href, "http://x").searchParams);

  it("links lead counts by creation date and owner", () => {
    expect(parse(leadsHref(base, { kind: "created" }))).toEqual({
      centre: id,
      from: "2026-11-01",
      to: "2026-11-30",
      owner: id,
    });
  });

  it("links call counts by call date and the person who called", () => {
    expect(parse(leadsHref(base, { kind: "connected" }))).toEqual({
      centre: id,
      ev: "connected",
      evFrom: "2026-11-01",
      evTo: "2026-11-30",
      evBy: id,
    });
  });

  it("links funnel steps to the cohort that reached a stage", () => {
    const q = parse(leadsHref(base, { kind: "entered", stages: ["a", "b"], cohort: true }));
    expect(q).toMatchObject({ ev: "entered", evStage: "a,b", from: "2026-11-01", to: "2026-11-30" });
    expect(q.evFrom).toBeUndefined();
  });

  it("carries UTM filters to the lead list", () => {
    const q = parse(leadsHref({ ...base, utm: { utm_source: "google", utm_medium: "-" } }, { kind: "called" }));
    expect(q).toMatchObject({ utm_source: "google", utm_medium: "-", ev: "called" });
    expect(q.utm_campaign).toBeUndefined();
  });

  it("lets a row override a filter", () => {
    expect(parse(leadsHref(base, { kind: "now" }, { owner: "unassigned", followUp: "overdue" }))).toEqual({
      centre: id,
      owner: "unassigned",
      followUp: "overdue",
    });
  });
});
