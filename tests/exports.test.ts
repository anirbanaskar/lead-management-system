import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/pool", () => ({ db: {} }));
vi.mock("@/lib/logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { chunked, exportResponse } = await import("@/lib/exports/stream");
const { resolveCallRange } = await import("@/lib/db/queries/calls-report");
const { callFiltersSchema } = await import("@/lib/validation/calls");

const rows = [
  ["L-1", "Asha Rao", "+919876543210", 85.5, '=HYPERLINK("http://x")'],
  ["L-2", 'Ravi, "RK" Kumar', "-", null, "line 1\nline 2\u0007"],
];

function spec(format: "csv" | "xlsx") {
  return exportResponse({
    format,
    fileBase: "leads-2026-12-06",
    sheetName: "Leads",
    header: ["ID", "Name", "Phone", "Marks", "Remarks"],
    chunks: () => chunked(["a", "b"], 1, async (c) => (c[0] === "a" ? [rows[0]] : [rows[1]])),
  });
}

describe("export downloads", () => {
  it("streams CSV with a BOM, quoting, and neutralised formulas", async () => {
    const res = spec("csv");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="leads-2026-12-06.csv"');
    expect(res.headers.get("cache-control")).toBe("no-store");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM, so Excel reads it as UTF-8
    const lines = new TextDecoder().decode(bytes).split("\r\n");
    expect(lines[0]).toBe("ID,Name,Phone,Marks,Remarks");
    // Phone stays a phone; a formula gets a leading apostrophe.
    expect(lines[1]).toBe(`L-1,Asha Rao,+919876543210,85.5,"'=HYPERLINK(""http://x"")"`);
    expect(lines[2]).toContain(`"Ravi, ""RK"" Kumar"`);
    expect(lines[2]).toContain(`"line 1\nline 2\u0007"`);
  });

  it("streams a valid XLSX: bold frozen header, numbers as numbers, formulas as plain text", async () => {
    const res = spec("xlsx");
    expect(res.headers.get("content-type")).toContain("spreadsheetml");
    const buf = Buffer.from(await res.arrayBuffer());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Leads")!;
    expect(ws.getRow(1).values).toEqual([undefined, "ID", "Name", "Phone", "Marks", "Remarks"]);
    expect(ws.getRow(1).font?.bold).toBe(true);
    expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
    expect(ws.getCell("C2").value).toBe("+919876543210");
    expect(ws.getCell("D2").value).toBe(85.5);
    expect(ws.getCell("E2").value).toBe('=HYPERLINK("http://x")'); // a string, not a formula
    expect(ws.getCell("E2").formula).toBeUndefined();
    expect(ws.getCell("E3").value).toBe("line 1\nline 2"); // control character stripped
    expect(ws.rowCount).toBe(3);
  });
});

describe("calls report date range", () => {
  const f = (q: Record<string, string>) => callFiltersSchema.parse(q);

  it("defaults to the last 7 IST days, today included", () => {
    expect(resolveCallRange(f({}), "2026-12-06")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(resolveCallRange(f({}), "2026-03-02")).toEqual({ from: "2026-02-24", to: "2026-03-02" });
  });

  it("accepts one end, and swaps a reversed range", () => {
    expect(resolveCallRange(f({ from: "2026-12-01" }), "2026-12-06")).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(resolveCallRange(f({ from: "2026-12-05", to: "2026-12-01" }), "2026-12-06")).toEqual({
      from: "2026-12-01",
      to: "2026-12-05",
    });
  });

  it("drops junk filter values instead of failing", () => {
    const parsed = f({ from: "yesterday", by: "not-a-uuid,00000000-0000-4000-8000-000000000001", pageSize: "7" });
    expect(parsed.from).toBeUndefined();
    expect(parsed.by).toEqual(["00000000-0000-4000-8000-000000000001"]);
    expect(parsed.pageSize).toBe(50);
  });
});
