import { describe, expect, it } from "vitest";
import { describeUtm, utmFromUrl } from "@/lib/domain/utm";
import { dashboardQueryString, dashboardQuerySchema, toDashboardFilters } from "@/lib/validation/dashboard";
import { leadFiltersSchema } from "@/lib/validation/leads";

describe("utmFromUrl", () => {
  it("reads UTM parameters from a landing page URL", () => {
    expect(
      utmFromUrl("https://example.com/neet/?utm_source=facebook&utm_medium=cpc&utm_campaign=NEET%202027&x=1#form"),
    ).toEqual({ utm_source: "facebook", utm_medium: "cpc", utm_campaign: "NEET 2027" });
  });

  it("accepts URLs without a scheme and ignores blanks", () => {
    expect(utmFromUrl("example.com/?utm_source=google&utm_term=")).toEqual({ utm_source: "google" });
  });

  it("returns nothing without a query string", () => {
    expect(utmFromUrl("https://example.com/")).toEqual({});
    expect(utmFromUrl(null)).toEqual({});
  });
});

describe("UTM filters", () => {
  it("parse on the lead list, with '-' meaning not set", () => {
    const f = leadFiltersSchema.parse({ utm_source: " google ", utm_medium: "-", utm_term: "" });
    expect(f.utm_source).toBe("google");
    expect(f.utm_medium).toBe("-");
    expect(f.utm_term).toBeUndefined();
    expect(describeUtm(f)).toEqual(["UTM source “google”", "No UTM medium"]);
  });

  it("round-trip through the dashboard query string", () => {
    const now = new Date("2026-12-15T06:00:00Z");
    const f = toDashboardFilters(dashboardQuerySchema.parse({ utm_campaign: "Diwali, 2026", utm_source: "-" }), now);
    expect(f.utm).toMatchObject({ utm_campaign: "Diwali, 2026", utm_source: "-" });
    const again = new URLSearchParams(dashboardQueryString(f));
    expect(again.get("utm_campaign")).toBe("Diwali, 2026");
    expect(again.get("utm_source")).toBe("-");
  });
});
