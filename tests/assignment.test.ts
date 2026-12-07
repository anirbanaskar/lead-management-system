import { describe, expect, it } from "vitest";
import { distributeRoundRobin, pickRoundRobin } from "@/lib/domain/assignment";

const c = (userId: string, lastAssignedAt: string | null, joinedAt = "2026-01-01T00:00:00Z") => ({
  userId,
  lastAssignedAt,
  joinedAt,
});

describe("pickRoundRobin", () => {
  it("returns null when there is nobody", () => {
    expect(pickRoundRobin([])).toBeNull();
  });

  it("never-assigned callers go first, in joining order", () => {
    const picked = pickRoundRobin([
      c("b", "2026-11-01T10:00:00Z"),
      c("c", null, "2026-03-01T00:00:00Z"),
      c("a", null, "2026-02-01T00:00:00Z"),
    ]);
    expect(picked?.userId).toBe("a");
  });

  it("otherwise the caller who waited longest", () => {
    const picked = pickRoundRobin([c("a", "2026-11-01T10:05:00Z"), c("b", "2026-11-01T10:00:00Z")]);
    expect(picked?.userId).toBe("b");
  });

  it("a newly added caller does not starve the others", () => {
    // New caller (null) gets one lead, then joins the rotation.
    const order = distributeRoundRobin(
      [c("a", "2026-11-01T10:00:00Z"), c("b", "2026-11-01T10:01:00Z"), c("new", null)],
      6,
    );
    expect(order).toEqual(["new", "a", "b", "new", "a", "b"]);
  });
});

describe("distributeRoundRobin", () => {
  it("spreads leads evenly", () => {
    const order = distributeRoundRobin([c("a", null), c("b", null), c("c", null)], 7);
    const counts = order.reduce<Record<string, number>>((m, u) => ({ ...m, [u]: (m[u] ?? 0) + 1 }), {});
    expect(counts).toEqual({ a: 3, b: 2, c: 2 });
  });
  it("returns nothing without candidates", () => {
    expect(distributeRoundRobin([], 3)).toEqual([]);
  });
});
