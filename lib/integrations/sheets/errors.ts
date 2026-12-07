/**
 * Turns Google API failures into a plain-English message and decides who is to blame:
 *  - "global": the spreadsheet as a whole can't be written (key, sharing, wrong ID, quota,
 *    Google down). Nothing is counted against individual rows; the sync pauses and retries.
 *  - otherwise the batch itself was rejected; those rows are retried with backoff and marked
 *    failed after MAX_ATTEMPTS.
 */
export interface SheetsFailure {
  global: boolean;
  /** HTTP status from Google, if any. */
  status: number | null;
  message: string;
}

const TRANSIENT_NET = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ENOTFOUND",
  "EPIPE",
  "ECONNABORTED",
]);

function statusOf(err: unknown): number | null {
  if (typeof err !== "object" || err === null) return null;
  const e = err as { status?: unknown; code?: unknown; response?: { status?: unknown } };
  for (const v of [e.status, e.response?.status, e.code]) {
    const n = typeof v === "string" && /^\d{3}$/.test(v) ? Number(v) : v;
    if (typeof n === "number" && n >= 100 && n < 600) return n;
  }
  return null;
}

function googleMessage(err: unknown): string {
  if (typeof err !== "object" || err === null) return String(err);
  const e = err as { message?: unknown; response?: { data?: { error?: { message?: unknown } | string } } };
  const data = e.response?.data?.error;
  const m = typeof data === "object" && data && typeof data.message === "string" ? data.message : e.message;
  return typeof m === "string" ? m : String(err);
}

export function classifySheetsError(err: unknown, serviceAccountEmail?: string): SheetsFailure {
  const status = statusOf(err);
  const raw = googleMessage(err).slice(0, 500);
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  const share = serviceAccountEmail ? ` Share the spreadsheet with ${serviceAccountEmail} as an Editor.` : "";

  if (status === 401 || /invalid_grant|invalid_client|unauthorized_client|DECODER|PEM|private key/i.test(raw)) {
    return {
      global: true,
      status,
      message: `Google rejected the service account key. Check GOOGLE_SERVICE_ACCOUNT_JSON_BASE64. (${raw})`,
    };
  }
  if (status === 403) {
    if (/quota|rate/i.test(raw)) {
      return { global: true, status, message: "Google Sheets usage limit reached; the sync will continue shortly." };
    }
    if (/has not been used|is disabled|SERVICE_DISABLED|API has not/i.test(raw)) {
      return {
        global: true,
        status,
        message: `The Google Sheets API is not enabled for the service account's Google Cloud project. (${raw})`,
      };
    }
    return { global: true, status, message: `The service account isn't allowed to edit this spreadsheet.${share}` };
  }
  if (status === 404) {
    return {
      global: true,
      status,
      message: "Spreadsheet not found. Check GOOGLE_SHEETS_SPREADSHEET_ID (the long ID in the sheet's URL).",
    };
  }
  if (status === 429) {
    return { global: true, status, message: "Google Sheets usage limit reached; the sync will continue shortly." };
  }
  if ((status !== null && status >= 500) || (status === null && typeof code === "string" && TRANSIENT_NET.has(code))) {
    return { global: true, status, message: `Google Sheets is not reachable right now. (${raw})` };
  }
  if (status === null && /timeout|timed out|network|socket|fetch failed/i.test(raw)) {
    return { global: true, status, message: `Google Sheets is not reachable right now. (${raw})` };
  }
  // 400 and anything unexpected: this batch was rejected.
  return { global: false, status, message: raw || "Google Sheets rejected the update." };
}

/** Transient errors worth waiting out during a full resync. */
export const isTransientSheetsError = (f: SheetsFailure) =>
  f.status === 429 ||
  (f.status !== null && f.status >= 500) ||
  (f.status === null && /not reachable/.test(f.message)) ||
  /usage limit/.test(f.message);
