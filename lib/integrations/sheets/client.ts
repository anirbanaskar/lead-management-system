import "server-only";
import { sheets as sheetsApi, type sheets_v4 } from "@googleapis/sheets";
import { JWT, OAuth2Client } from "google-auth-library";
import { getEnv } from "@/lib/env";
import { a1, ALL_TABS, columnLetter, headerRow, type Cell, type TabDef } from "@/lib/integrations/sheets/tabs";

/**
 * Thin wrapper over the official Sheets v4 client. Every method is one API request
 * (Google allows ~60 write requests a minute per service account), so callers batch.
 */

export type SheetsConfig =
  | { ok: true; spreadsheetId: string; clientEmail: string; privateKey: string; baseUrl?: string }
  | { ok: false; reason: "not_configured" | "bad_key"; message: string; clientEmail?: string };

/** Reads the service account from env. The key itself never leaves this module. */
export function getSheetsConfig(): SheetsConfig {
  const env = getEnv();
  if (!env.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 || !env.GOOGLE_SHEETS_SPREADSHEET_ID) {
    return {
      ok: false,
      reason: "not_configured",
      message: "Set GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 and GOOGLE_SHEETS_SPREADSHEET_ID to turn on the backup.",
    };
  }
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64.trim();
  let parsed: { client_email?: unknown; private_key?: unknown };
  try {
    // Base64 per the brief; a pasted raw JSON key is accepted too.
    parsed = JSON.parse(raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"));
  } catch {
    return {
      ok: false,
      reason: "bad_key",
      message: "GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 is not a base64-encoded JSON key file.",
    };
  }
  if (typeof parsed.client_email !== "string" || typeof parsed.private_key !== "string") {
    return {
      ok: false,
      reason: "bad_key",
      message: "The service account key is missing client_email or private_key. Download a new JSON key.",
    };
  }
  return {
    ok: true,
    spreadsheetId: env.GOOGLE_SHEETS_SPREADSHEET_ID,
    clientEmail: parsed.client_email,
    privateKey: parsed.private_key,
    baseUrl: env.GOOGLE_SHEETS_API_BASE_URL,
  };
}

/** The service account email, for the status page (not a secret). */
export function serviceAccountEmail(): string | null {
  const c = getSheetsConfig();
  return c.ok ? c.clientEmail : (c.clientEmail ?? null);
}

export const spreadsheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;

interface TabInfo {
  sheetId: number;
  rowCount: number;
  columnCount: number;
}

const LAYOUT_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 60_000;

export class SheetsClient {
  private layout: Map<string, TabInfo> | null = null;
  private layoutAt = 0;

  constructor(
    private readonly api: sheets_v4.Sheets,
    readonly spreadsheetId: string,
    readonly clientEmail: string,
  ) {}

  /** Forget the cached tab layout (after an error, someone may have deleted or renamed a tab). */
  invalidate(): void {
    this.layout = null;
  }

  /**
   * Make sure every tab exists with enough columns and the right header row. Missing tabs are
   * created with a frozen bold header and a "warning only" protection (people can still edit,
   * but Sheets warns them that the app overwrites these tabs). Cached for 10 minutes.
   * Returns the tabs it had to create (so a deleted tab can be refilled).
   */
  async ensureTabs(force = false): Promise<string[]> {
    if (!force && this.layout && Date.now() - this.layoutAt < LAYOUT_TTL_MS) return [];
    const meta = await this.api.spreadsheets.get(
      {
        spreadsheetId: this.spreadsheetId,
        fields: "sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))",
      },
      { timeout: REQUEST_TIMEOUT_MS },
    );
    const layout = new Map<string, TabInfo>();
    for (const s of meta.data.sheets ?? []) {
      const p = s.properties;
      if (p?.title && p.sheetId !== undefined && p.sheetId !== null) {
        layout.set(p.title, {
          sheetId: p.sheetId,
          rowCount: p.gridProperties?.rowCount ?? 0,
          columnCount: p.gridProperties?.columnCount ?? 0,
        });
      }
    }

    const missing = ALL_TABS.filter((t) => !layout.has(t.title));
    const requests: sheets_v4.Schema$Request[] = [];
    for (const t of missing) {
      requests.push({
        addSheet: {
          properties: {
            title: t.title,
            gridProperties: { rowCount: 1000, columnCount: t.columns.length, frozenRowCount: 1 },
          },
        },
      });
    }
    for (const t of ALL_TABS) {
      const info = layout.get(t.title);
      if (info && info.columnCount < t.columns.length) {
        requests.push({
          appendDimension: { sheetId: info.sheetId, dimension: "COLUMNS", length: t.columns.length - info.columnCount },
        });
        info.columnCount = t.columns.length;
      }
    }
    if (requests.length) {
      const res = await this.api.spreadsheets.batchUpdate(
        { spreadsheetId: this.spreadsheetId, requestBody: { requests } },
        { timeout: REQUEST_TIMEOUT_MS },
      );
      const added: sheets_v4.Schema$Request[] = [];
      for (const reply of res.data.replies ?? []) {
        const p = reply.addSheet?.properties;
        if (p?.title && p.sheetId !== undefined && p.sheetId !== null) {
          layout.set(p.title, {
            sheetId: p.sheetId,
            rowCount: p.gridProperties?.rowCount ?? 1000,
            columnCount: p.gridProperties?.columnCount ?? 26,
          });
          added.push(
            {
              repeatCell: {
                range: { sheetId: p.sheetId, startRowIndex: 0, endRowIndex: 1 },
                cell: { userEnteredFormat: { textFormat: { bold: true } } },
                fields: "userEnteredFormat.textFormat.bold",
              },
            },
            {
              addProtectedRange: {
                protectedRange: {
                  range: { sheetId: p.sheetId },
                  warningOnly: true,
                  description:
                    "Written by the Admissions CRM. Changes here are overwritten; don't sort or delete rows.",
                },
              },
            },
          );
        }
      }
      if (added.length) {
        await this.api.spreadsheets.batchUpdate(
          { spreadsheetId: this.spreadsheetId, requestBody: { requests: added } },
          { timeout: REQUEST_TIMEOUT_MS },
        );
      }
    }

    // Header rows (cheap, and repairs a header someone typed over).
    await this.api.spreadsheets.values.batchUpdate(
      {
        spreadsheetId: this.spreadsheetId,
        requestBody: {
          valueInputOption: "RAW",
          data: ALL_TABS.map((t) => ({ range: a1(t.title, "A1"), values: [headerRow(t)] })),
        },
      },
      { timeout: REQUEST_TIMEOUT_MS },
    );

    this.layout = layout;
    this.layoutAt = Date.now();
    return missing.map((t) => t.title);
  }

  private info(tab: TabDef): TabInfo {
    const i = this.layout?.get(tab.title);
    if (!i) throw new Error(`Tab ${tab.title} is missing; call ensureTabs() first.`);
    return i;
  }

  /** Grow the tab so row `lastRow` exists (values.update can't write past the grid). */
  async ensureRows(tab: TabDef, lastRow: number): Promise<void> {
    const info = this.info(tab);
    if (lastRow <= info.rowCount) return;
    const length = Math.max(lastRow - info.rowCount, 1000);
    await this.api.spreadsheets.batchUpdate(
      {
        spreadsheetId: this.spreadsheetId,
        requestBody: { requests: [{ appendDimension: { sheetId: info.sheetId, dimension: "ROWS", length } }] },
      },
      { timeout: REQUEST_TIMEOUT_MS },
    );
    info.rowCount += length;
  }

  /** Column A values at the given rows (blank → ""). One request. */
  async readIds(tab: TabDef, rows: number[]): Promise<Map<number, string>> {
    const out = new Map<number, string>();
    if (rows.length === 0) return out;
    const res = await this.api.spreadsheets.values.batchGet(
      {
        spreadsheetId: this.spreadsheetId,
        ranges: rows.map((r) => a1(tab.title, `A${r}`)),
        valueRenderOption: "UNFORMATTED_VALUE",
      },
      { timeout: REQUEST_TIMEOUT_MS },
    );
    (res.data.valueRanges ?? []).forEach((vr, i) => out.set(rows[i], String(vr.values?.[0]?.[0] ?? "")));
    return out;
  }

  /** Whole column A below the header: index 0 = row 2. */
  async readIdColumn(tab: TabDef): Promise<string[]> {
    const res = await this.api.spreadsheets.values.get(
      { spreadsheetId: this.spreadsheetId, range: a1(tab.title, "A2:A"), valueRenderOption: "UNFORMATTED_VALUE" },
      { timeout: REQUEST_TIMEOUT_MS },
    );
    return (res.data.values ?? []).map((r) => String(r?.[0] ?? ""));
  }

  /** Overwrite whole rows at known row numbers. One request. */
  async writeRows(tab: TabDef, updates: { row: number; values: Cell[] }[]): Promise<void> {
    if (updates.length === 0) return;
    const last = columnLetter(tab.columns.length);
    await this.api.spreadsheets.values.batchUpdate(
      {
        spreadsheetId: this.spreadsheetId,
        requestBody: {
          valueInputOption: "RAW",
          data: updates.map((u) => ({ range: a1(tab.title, `A${u.row}:${last}${u.row}`), values: [u.values] })),
        },
      },
      { timeout: REQUEST_TIMEOUT_MS },
    );
  }

  /** Write a block of rows starting at `startRow`. One request. */
  async writeBlock(tab: TabDef, startRow: number, rows: Cell[][]): Promise<void> {
    if (rows.length === 0) return;
    const last = columnLetter(tab.columns.length);
    await this.api.spreadsheets.values.update(
      {
        spreadsheetId: this.spreadsheetId,
        range: a1(tab.title, `A${startRow}:${last}${startRow + rows.length - 1}`),
        valueInputOption: "RAW",
        requestBody: { values: rows },
      },
      { timeout: REQUEST_TIMEOUT_MS },
    );
  }

  /** Add rows after the last filled row. One request. */
  async append(tab: TabDef, rows: Cell[][]): Promise<void> {
    if (rows.length === 0) return;
    await this.api.spreadsheets.values.append(
      {
        spreadsheetId: this.spreadsheetId,
        range: a1(tab.title, "A1"),
        valueInputOption: "RAW",
        insertDataOption: "INSERT_ROWS",
        requestBody: { values: rows },
      },
      { timeout: REQUEST_TIMEOUT_MS },
    );
    // INSERT_ROWS grows the grid; the cached count is now stale.
    const info = this.layout?.get(tab.title);
    if (info) info.rowCount += rows.length;
  }

  /** Empty every row below the header (keeps the tab, its formatting and filter views). */
  async clearData(tab: TabDef): Promise<void> {
    await this.api.spreadsheets.values.clear(
      { spreadsheetId: this.spreadsheetId, range: a1(tab.title, "A2:ZZ") },
      { timeout: REQUEST_TIMEOUT_MS },
    );
  }
}

const globalForSheets = globalThis as unknown as { __lmsSheets?: { key: string; client: SheetsClient } };

/** One client per process (and per spreadsheet / key). */
export function getSheetsClient(cfg: Extract<SheetsConfig, { ok: true }>): SheetsClient {
  const key = `${cfg.spreadsheetId}|${cfg.clientEmail}|${cfg.baseUrl ?? ""}`;
  const cached = globalForSheets.__lmsSheets;
  if (cached?.key === key) return cached.client;

  let auth: OAuth2Client;
  if (cfg.baseUrl) {
    // Test mode (mock API): no Google sign-in.
    auth = new OAuth2Client();
    auth.setCredentials({ access_token: "test-token", expiry_date: Date.now() + 10 * 365 * 86_400_000 });
  } else {
    auth = new JWT({
      email: cfg.clientEmail,
      key: cfg.privateKey,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
  }
  const api = sheetsApi({
    version: "v4",
    auth,
    retry: false, // our own backoff decides when to try again
    ...(cfg.baseUrl ? { rootUrl: `${cfg.baseUrl}/` } : {}),
  });
  const client = new SheetsClient(api, cfg.spreadsheetId, cfg.clientEmail);
  globalForSheets.__lmsSheets = { key, client };
  return client;
}
