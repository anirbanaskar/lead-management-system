import { describe, expect, it } from "vitest";
import { classifySheetsError, isTransientSheetsError } from "@/lib/integrations/sheets/errors";
import {
  a1,
  ALL_TABS,
  CALLS_TAB,
  columnLetter,
  headerRow,
  LEADS_TAB,
  MAX_CELL_CHARS,
  pauseMinutes,
  retryDelayMinutes,
  toCell,
  toRow,
} from "@/lib/integrations/sheets/tabs";

describe("sheet layout", () => {
  it("converts column numbers to letters", () => {
    expect(columnLetter(1)).toBe("A");
    expect(columnLetter(26)).toBe("Z");
    expect(columnLetter(27)).toBe("AA");
    expect(columnLetter(46)).toBe("AT");
    expect(columnLetter(702)).toBe("ZZ");
    expect(columnLetter(703)).toBe("AAA");
  });

  it("quotes tab names in A1 references", () => {
    expect(a1("Stage_History", "A2")).toBe("'Stage_History'!A2");
    expect(a1("Bob's", "A1")).toBe("'Bob''s'!A1");
  });

  it("starts every tab with its ID column and has unique headers and keys", () => {
    for (const tab of ALL_TABS) {
      expect(tab.columns[0][1]).toBe("id");
      expect(new Set(headerRow(tab)).size).toBe(tab.columns.length);
      expect(new Set(tab.columns.map(([, k]) => k)).size).toBe(tab.columns.length);
      // the clear range in client.clearData is A2:ZZ
      expect(tab.columns.length).toBeLessThanOrEqual(702);
    }
  });

  it("includes what the brief asks for on the Leads and Calls tabs", () => {
    const leads = headerRow(LEADS_TAB).join("|");
    for (const h of ["Centre", "Class", "Program", "Source", "Form", "Stage", "Owner", "Last status", "Last remark"]) {
      expect(leads).toContain(h);
    }
    expect(leads).toContain("Next follow-up (IST)");
    expect(leads).toContain("Created (ISO)");
    const calls = headerRow(CALLS_TAB).join("|");
    for (const h of [
      "Lead name",
      "Phone",
      "Caller",
      "Status",
      "Remarks",
      "Stage before",
      "Stage after",
      "Next follow-up",
    ]) {
      expect(calls).toContain(h);
    }
  });

  it("turns values into safe cells", () => {
    expect(toCell(null)).toBe("");
    expect(toCell(undefined)).toBe("");
    expect(toCell(85.5)).toBe(85.5);
    expect(toCell(Number.NaN)).toBe("");
    expect(toCell(true)).toBe("Yes");
    expect(toCell("+919876543210")).toBe("+919876543210"); // stays text (RAW input)
    expect(toCell("=IMPORTXML(1)")).toBe("=IMPORTXML(1)"); // RAW: stored as text, never run
    const long = toCell("x".repeat(MAX_CELL_CHARS + 10)) as string;
    expect(long.length).toBe(MAX_CELL_CHARS);
  });

  it("orders a row by the tab's columns", () => {
    const row = toRow(CALLS_TAB, {
      id: "c1",
      called_ist: "2026-12-05 10:00",
      remarks: "Call back",
      duration_seconds: 42,
    });
    expect(row).toHaveLength(CALLS_TAB.columns.length);
    expect(row[0]).toBe("c1");
    expect(row[1]).toBe("2026-12-05 10:00");
    expect(row[CALLS_TAB.columns.findIndex(([, k]) => k === "duration_seconds")]).toBe(42);
    expect(row[CALLS_TAB.columns.findIndex(([, k]) => k === "lead_name")]).toBe("");
  });
});

describe("retry policy", () => {
  it("backs rows off exponentially", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(retryDelayMinutes)).toEqual([1, 2, 4, 8, 16, 32, 64, 120]);
  });

  it("pauses the whole sync for at most 30 minutes", () => {
    expect([1, 2, 3, 5, 6, 20].map(pauseMinutes)).toEqual([1, 2, 4, 16, 30, 30]);
  });
});

describe("Google error classification", () => {
  const gaxios = (status: number, message: string) => ({
    status,
    message,
    response: { status, data: { error: { message } } },
  });
  const email = "backup@proj.iam.gserviceaccount.com";

  it("explains sharing problems and pauses the sync", () => {
    const f = classifySheetsError(gaxios(403, "The caller does not have permission"), email);
    expect(f.global).toBe(true);
    expect(f.message).toContain(email);
  });

  it("treats a disabled API as a setup problem", () => {
    const f = classifySheetsError(
      gaxios(403, "Google Sheets API has not been used in project 123 before or it is disabled"),
    );
    expect(f.global).toBe(true);
    expect(f.message).toMatch(/not enabled/);
  });

  it("treats a wrong spreadsheet ID, quota, outages and network errors as global", () => {
    expect(classifySheetsError(gaxios(404, "Requested entity was not found.")).message).toMatch(/SPREADSHEET_ID/);
    const quota = classifySheetsError(gaxios(429, "Quota exceeded"));
    expect(quota.global).toBe(true);
    expect(isTransientSheetsError(quota)).toBe(true);
    const down = classifySheetsError(gaxios(503, "Service unavailable"));
    expect(down.global && isTransientSheetsError(down)).toBe(true);
    const net = classifySheetsError(Object.assign(new Error("connect ECONNRESET"), { code: "ECONNRESET" }));
    expect(net.global && isTransientSheetsError(net)).toBe(true);
  });

  it("recognises a bad key", () => {
    const f = classifySheetsError(new Error("invalid_grant: Invalid JWT Signature."));
    expect(f.global).toBe(true);
    expect(f.message).toMatch(/service account key/);
    expect(isTransientSheetsError(f)).toBe(false);
  });

  it("blames the batch for a 400", () => {
    const f = classifySheetsError(gaxios(400, "Your input contains more than the maximum of 50000 characters"));
    expect(f.global).toBe(false);
    expect(f.message).toContain("50000");
    expect(isTransientSheetsError(f)).toBe(false);
  });
});
