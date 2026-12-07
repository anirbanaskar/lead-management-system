import "server-only";
import { PassThrough, Readable } from "node:stream";
import ExcelJS from "exceljs";
import { csvCell } from "@/lib/import/csv";
import { logger } from "@/lib/logger";

export const EXPORT_FORMATS = ["csv", "xlsx"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** Hard cap per file. Bigger exports must be narrowed (date range, centre …). */
export const EXPORT_MAX_ROWS = 50_000;

export interface ExportSpec {
  format: ExportFormat;
  /** File name without extension, e.g. "leads-2026-12-06". */
  fileBase: string;
  sheetName: string;
  header: string[];
  /** Column widths for XLSX (characters). */
  widths?: number[];
  /** Rows in chunks, in file order. Consumed once, lazily, while the response streams. */
  chunks: () => AsyncIterable<unknown[][]>;
}

// XML 1.0 forbids most control characters; one in a remark would corrupt the whole .xlsx.
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const EXCEL_MAX_CELL = 32_767;

function xlsxCell(v: unknown): string | number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v).replace(XML_INVALID, "");
  // Plain strings are written as text, never as formulas, so "=…" is harmless in XLSX.
  return s.length > EXCEL_MAX_CELL ? s.slice(0, EXCEL_MAX_CELL) : s;
}

const csvLine = (row: unknown[]) => row.map(csvCell).join(",") + "\r\n";

/**
 * Streams a CSV or XLSX download. Rows are fetched chunk by chunk while the file is written,
 * so a 50,000-row export never sits in memory at once.
 * CSV: UTF-8 with BOM (Excel opens Indian names correctly), formula-like cells neutralised.
 */
export function exportResponse(spec: ExportSpec): Response {
  const fileName = `${spec.fileBase}.${spec.format}`;
  const headers = {
    "content-type":
      spec.format === "csv"
        ? "text/csv; charset=utf-8"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "content-disposition": `attachment; filename="${fileName}"`,
    "cache-control": "no-store",
  };
  return new Response(spec.format === "csv" ? csvStream(spec) : xlsxStream(spec), { headers });
}

function csvStream(spec: ExportSpec): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  let it: AsyncIterator<unknown[][]> | null = null;
  return new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(enc.encode("﻿" + csvLine(spec.header)));
    },
    async pull(ctrl) {
      it ??= spec.chunks()[Symbol.asyncIterator]();
      try {
        const { value, done } = await it.next();
        if (done) ctrl.close();
        else ctrl.enqueue(enc.encode(value.map(csvLine).join("")));
      } catch (err) {
        logger.error("export failed while streaming", { file: spec.fileBase, err });
        ctrl.error(err);
      }
    },
    async cancel() {
      await it?.return?.();
    },
  });
}

function xlsxStream(spec: ExportSpec): ReadableStream<Uint8Array> {
  const out = new PassThrough();
  void (async () => {
    const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true, useSharedStrings: false });
    wb.creator = "Admissions CRM";
    const ws = wb.addWorksheet(spec.sheetName.slice(0, 31), { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = spec.header.map((h, i) => ({ header: h, key: `c${i}`, width: spec.widths?.[i] ?? 18 }));
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).commit();
    for await (const chunk of spec.chunks()) {
      for (const row of chunk) ws.addRow(row.map(xlsxCell)).commit();
    }
    ws.commit();
    await wb.commit();
  })().catch((err) => {
    logger.error("export failed while streaming", { file: spec.fileBase, err });
    out.destroy(err instanceof Error ? err : new Error(String(err)));
  });
  return Readable.toWeb(out) as ReadableStream<Uint8Array>;
}

/** Splits ids into chunks and maps each chunk to rows (keeps the ids' order). */
export async function* chunked<T>(
  ids: string[],
  size: number,
  load: (chunk: string[]) => Promise<T[]>,
): AsyncGenerator<T[]> {
  for (let i = 0; i < ids.length; i += size) yield await load(ids.slice(i, i + size));
}

/** "2026-12-06" in IST, for file names. */
export function istDateStamp(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
}
