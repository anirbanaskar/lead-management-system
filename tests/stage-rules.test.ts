import { describe, expect, it } from "vitest";
import { decideStageAfterCall, type StageRef } from "@/lib/domain/stage-rules";

const s = (code: string, sortOrder: number, kind: StageRef["kind"] = "open"): StageRef => ({
  id: code,
  code,
  sortOrder,
  kind,
});
const NEW = s("new", 10);
const CONTACTED = s("contacted", 20);
const INTERESTED = s("interested", 30);
const VISIT_DONE = s("campus_visit_done", 60);
const ADMITTED = s("admitted", 90, "won");
const LOST = s("lost", 100, "lost");

const base = { contacted: CONTACTED, isConnected: true, isTerminal: false, forwardOnly: true };

describe("decideStageAfterCall", () => {
  it("first connected call moves New → Contacted when the status has no mapping", () => {
    expect(decideStageAfterCall({ ...base, current: NEW, mapped: null }).code).toBe("contacted");
  });

  it("a not-connected call leaves New alone", () => {
    expect(decideStageAfterCall({ ...base, current: NEW, mapped: null, isConnected: false }).code).toBe("new");
  });

  it("mapped status moves forward", () => {
    expect(decideStageAfterCall({ ...base, current: CONTACTED, mapped: INTERESTED }).code).toBe("interested");
  });

  it("forward-only: never moves back down the funnel", () => {
    expect(decideStageAfterCall({ ...base, current: VISIT_DONE, mapped: INTERESTED }).code).toBe("campus_visit_done");
  });

  it("forward-only off: follows the mapping even backwards", () => {
    expect(decideStageAfterCall({ ...base, forwardOnly: false, current: VISIT_DONE, mapped: INTERESTED }).code).toBe(
      "interested",
    );
  });

  it("won / lost mappings always apply", () => {
    expect(decideStageAfterCall({ ...base, current: VISIT_DONE, mapped: ADMITTED, isTerminal: true }).code).toBe(
      "admitted",
    );
    expect(decideStageAfterCall({ ...base, current: INTERESTED, mapped: LOST, isTerminal: true }).code).toBe("lost");
  });

  it("a Lost lead with a non-closing status reopens", () => {
    expect(decideStageAfterCall({ ...base, current: LOST, mapped: INTERESTED }).code).toBe("interested");
    expect(decideStageAfterCall({ ...base, current: LOST, mapped: null }).code).toBe("contacted");
  });

  it("a closed lead stays closed when the status also closes it", () => {
    expect(decideStageAfterCall({ ...base, current: LOST, mapped: null, isTerminal: true }).code).toBe("lost");
  });

  it("an Admin's explicit stage wins over everything", () => {
    expect(decideStageAfterCall({ ...base, current: NEW, mapped: ADMITTED, override: VISIT_DONE }).code).toBe(
      "campus_visit_done",
    );
  });
});
