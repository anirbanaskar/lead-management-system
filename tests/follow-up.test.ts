import { describe, expect, it } from "vitest";
import { followUpPresets, fromIstInputValue, istAt, toIstInputValue } from "@/lib/domain/follow-up";

// 29 Nov 2026, 10:00 IST = 04:30 UTC
const MORNING = new Date("2026-11-29T04:30:00Z");
// 29 Nov 2026, 23:50 IST = 18:20 UTC (IST date is already the 29th, UTC too)
const LATE_NIGHT = new Date("2026-11-29T18:20:00Z");
// 30 Nov 2026, 00:20 IST = 29 Nov 18:50 UTC — IST and UTC are on different days
const AFTER_MIDNIGHT_IST = new Date("2026-11-29T18:50:00Z");

const byKey = (now: Date) => Object.fromEntries(followUpPresets(now).map((p) => [p.key, p.at.toISOString()]));

describe("istAt", () => {
  it("builds IST wall-clock times", () => {
    expect(istAt(MORNING, 0, 18).toISOString()).toBe("2026-11-29T12:30:00.000Z");
    expect(istAt(MORNING, 1, 11).toISOString()).toBe("2026-11-30T05:30:00.000Z");
  });
  it("uses the IST calendar day, not UTC's", () => {
    // 00:20 IST on the 30th: "today" is the 30th, so tomorrow 11 am is 1 Dec.
    expect(istAt(AFTER_MIDNIGHT_IST, 1, 11).toISOString()).toBe("2026-12-01T05:30:00.000Z");
  });
});

describe("followUpPresets", () => {
  it("morning: all chips, 6 pm today included", () => {
    const p = byKey(MORNING);
    expect(p["2h"]).toBe("2026-11-29T06:30:00.000Z"); // 12:00 IST
    expect(p.evening).toBe("2026-11-29T12:30:00.000Z"); // 18:00 IST today
    expect(p.tomorrow).toBe("2026-11-30T05:30:00.000Z");
    expect(p["3d"]).toBe("2026-12-02T05:30:00.000Z");
    expect(p["1w"]).toBe("2026-12-06T05:30:00.000Z");
  });
  it("late at night: no 'this evening' chip", () => {
    expect(byKey(LATE_NIGHT).evening).toBeUndefined();
  });
  it("+2 hours rounds up to 5 minutes", () => {
    const p = byKey(new Date("2026-11-29T04:32:10Z"));
    expect(p["2h"]).toBe("2026-11-29T06:35:00.000Z");
  });
});

describe("datetime-local in IST", () => {
  it("round-trips", () => {
    expect(toIstInputValue(MORNING)).toBe("2026-11-29T10:00");
    expect(fromIstInputValue("2026-11-29T18:00")?.toISOString()).toBe("2026-11-29T12:30:00.000Z");
  });
  it("rejects junk", () => {
    expect(fromIstInputValue("")).toBeNull();
    expect(fromIstInputValue("tomorrow")).toBeNull();
  });
});
