import "server-only";
import ExcelJS from "exceljs";
import { decodeText, parseCsv } from "@/lib/import/csv";

export const MAX_IMPORT_ROWS = 20_000;
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const MAX_COLUMNS = 100;

export interface SheetData {
  headers: string[];
  rows: Record<string, string>[];
  /** Spreadsheet row number of each data row (for error messages: "row 14"). */
  rowNumbers: number[];
}

export class ImportFileError extends Error {}

/** Header cells → unique, non-empty names ("Phone", "Phone (2)", "Column 5"). */
function cleanHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h, i) => {
    let name = h.replace(/\s+/g, " ").trim() || `Column ${i + 1}`;
    const n = seen.get(name.toLowerCase()) ?? 0;
    seen.set(name.toLowerCase(), n + 1);
    if (n > 0) name = `${name} (${n + 1})`;
    return name.slice(0, 120);
  });
}

function toTable(matrix: string[][], firstRowNumber = 1): SheetData {
  const headerIdx = matrix.findIndex((r) => r.some((c) => c.trim() !== ""));
  if (headerIdx === -1) throw new ImportFileError("The file is empty.");
  const width = Math.min(MAX_COLUMNS, Math.max(...matrix.slice(headerIdx, headerIdx + 50).map((r) => r.length)));
  const headers = cleanHeaders(Array.from({ length: width }, (_, i) => matrix[headerIdx][i] ?? ""));
  const rows: Record<string, string>[] = [];
  const rowNumbers: number[] = [];
  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const cells = matrix[r];
    if (!cells.some((c) => c && c.trim() !== "")) continue;
    if (rows.length >= MAX_IMPORT_ROWS) {
      throw new ImportFileError(
        `The file has more than ${MAX_IMPORT_ROWS.toLocaleString("en-IN")} rows. Split it into smaller files.`,
      );
    }
    const rec: Record<string, string> = {};
    headers.forEach((h, i) => {
      const v = (cells[i] ?? "").trim();
      if (v) rec[h] = v.slice(0, 2000);
    });
    rows.push(rec);
    rowNumbers.push(r + firstRowNumber);
  }
  if (rows.length === 0) throw new ImportFileError("No data rows found under the header row.");
  return { headers, rows, rowNumbers };
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isInteger(v) ? v.toFixed(0) : String(v);
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (v instanceof Date) {
    // Excel dates are stored as UTC midnight; keep the calendar date.
    return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  }
  if (typeof v === "object") {
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((t) => t.text).join("");
    if ("text" in v && typeof v.text === "string") return v.text;
    if ("result" in v) return cellText(v.result as ExcelJS.CellValue);
    if ("error" in v) return "";
  }
  return String(v);
}

export async function readWorkbookSheets(buf: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new ImportFileError("This doesn't look like a valid .xlsx file. Save it as Excel Workbook (.xlsx) or CSV.");
  }
  return wb;
}

export function sheetSummaries(wb: ExcelJS.Workbook): { name: string; rows: number }[] {
  return wb.worksheets
    .filter((ws) => ws.state !== "hidden" && ws.state !== "veryHidden")
    .map((ws) => ({ name: ws.name, rows: Math.max(0, ws.actualRowCount - 1) }));
}

export function readSheet(wb: ExcelJS.Workbook, name: string): SheetData {
  const ws = wb.getWorksheet(name);
  if (!ws) throw new ImportFileError(`Sheet "${name}" not found.`);
  const matrix: string[][] = [];
  let first = 0;
  ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    if (!first) first = rowNumber;
    const values = row.values as ExcelJS.CellValue[]; // 1-based
    const cells: string[] = [];
    for (let c = 1; c < Math.min(values.length, MAX_COLUMNS + 1); c++) cells.push(cellText(values[c]).trim());
    matrix[rowNumber - first] = cells;
  });
  for (let i = 0; i < matrix.length; i++) matrix[i] ??= [];
  return toTable(matrix, first || 1);
}

export function readCsv(buf: Buffer): SheetData {
  return toTable(parseCsv(decodeText(buf)));
}
