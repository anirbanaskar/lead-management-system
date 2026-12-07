import { describe, expect, it } from "vitest";
import type { PendingPush } from "@/lib/db/queries/notifications";
import { BATCH_THRESHOLD, buildPayloads } from "@/lib/push/payloads";

const n = (i: number, leadId: string | null = `lead-${i}`): PendingPush => ({
  id: `n${i}`,
  userId: "u1",
  type: "follow_up_due",
  title: `Follow-up at 2:15 pm: Lead ${i}`,
  body: "Interested",
  url: leadId ? `/leads/${leadId}` : null,
  leadId,
  projectId: "p1",
  toOwner: false,
});

describe("buildPayloads", () => {
  it("sends each alert on its own up to the threshold, tagged per lead", () => {
    const out = buildPayloads([n(1), n(2)]);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ title: n(1).title, body: "Interested", url: "/leads/lead-1", tag: "lead-lead-1" });
  });

  it("falls back to / and a per-notification tag when there is no lead", () => {
    const [p] = buildPayloads([n(1, null)]);
    expect(p.url).toBe("/");
    expect(p.tag).toBe("n-n1");
  });

  it("collapses a burst into one summary that opens My Day", () => {
    const items = Array.from({ length: BATCH_THRESHOLD + 3 }, (_, i) => n(i + 1));
    const out = buildPayloads(items);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe(`${items.length} new alerts`);
    expect(out[0].url).toBe("/my-day");
    expect(out[0].body?.split("\n")).toEqual([items[0].title, items[1].title, items[2].title, "+3 more"]);
  });
});
