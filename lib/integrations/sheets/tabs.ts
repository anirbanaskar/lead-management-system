/**
 * Layout of the Google Sheets backup. Pure (no I/O), so it is unit-tested.
 *
 * Every tab is a header row + one row per record. Values are written RAW, so text such as
 * "+919876543210" or "=SUM(…)" is stored exactly as typed (no number or formula parsing).
 * Dates are IST "YYYY-MM-DD HH:mm" text — readable, and it sorts correctly; the main
 * timestamps also have a raw ISO (UTC) column. The SQL in lib/db/queries/sheets.ts returns
 * columns named exactly like the `key`s below.
 */

export type Cell = string | number;
export type SheetRow = Record<string, unknown>;

export interface TabDef {
  /** Tab title in the spreadsheet. */
  title: "Leads" | "Calls" | "Stage_History" | "Users";
  /** "upsert": one row per record, kept up to date (row number remembered in sheet_row_map).
   *  "append": rows are only ever added. */
  mode: "upsert" | "append";
  columns: readonly (readonly [header: string, key: string])[];
}

export const LEADS_TAB: TabDef = {
  title: "Leads",
  mode: "upsert",
  columns: [
    ["Lead ID", "id"],
    ["Name", "full_name"],
    ["Phone", "phone"],
    ["Alt phone", "alt_phone"],
    ["Email", "email"],
    ["City", "city"],
    ["State", "state"],
    ["Centre", "centre"],
    ["Class", "class"],
    ["Program", "program"],
    ["School", "school_name"],
    ["Board", "board"],
    ["Medium", "medium"],
    ["Marks %", "marks_percentage"],
    ["Parent name", "parent_name"],
    ["Parent phone", "parent_phone"],
    ["Source", "source"],
    ["Form", "form_name"],
    ["Campaign", "campaign_name"],
    ["Ad set / ad group", "adset_name"],
    ["Ad", "ad_name"],
    ["UTM source", "utm_source"],
    ["UTM medium", "utm_medium"],
    ["UTM campaign", "utm_campaign"],
    ["Stage", "stage"],
    ["Stage changed (IST)", "stage_changed_ist"],
    ["Owner", "owner"],
    ["Last status", "last_status"],
    ["Last remark", "last_remarks"],
    ["Next follow-up (IST)", "next_follow_up_ist"],
    ["Priority", "priority"],
    ["Open / closed", "open_closed"],
    ["Calls", "total_calls"],
    ["Connected calls", "connected_calls"],
    ["First call (IST)", "first_called_ist"],
    ["Last call (IST)", "last_called_ist"],
    ["Enquiries", "enquiry_count"],
    ["Last enquiry (IST)", "last_enquiry_ist"],
    ["Admission date", "admission_date"],
    ["Fee amount", "fee_amount"],
    ["Test lead", "is_test"],
    ["Created (IST)", "created_ist"],
    ["Updated (IST)", "updated_ist"],
    ["Created (ISO)", "created_iso"],
    ["Updated (ISO)", "updated_iso"],
    ["Next follow-up (ISO)", "next_follow_up_iso"],
    // Added later: kept at the end so rows already in a backup sheet stay aligned.
    ["UTM term", "utm_term"],
    ["UTM content", "utm_content"],
    ["Landing page", "landing_page"],
  ],
};

export const CALLS_TAB: TabDef = {
  title: "Calls",
  mode: "append",
  columns: [
    ["Call ID", "id"],
    ["Called at (IST)", "called_ist"],
    ["Lead ID", "lead_id"],
    ["Lead name", "lead_name"],
    ["Phone", "phone"],
    ["Centre", "centre"],
    ["Caller", "counsellor"],
    ["Status", "status"],
    ["Status group", "category"],
    ["Connected", "connected"],
    ["Duration (sec)", "duration_seconds"],
    ["Duration is approximate", "duration_approx"],
    ["Remarks", "remarks"],
    ["Stage before", "stage_before"],
    ["Stage after", "stage_after"],
    ["Next follow-up (IST)", "next_follow_up_ist"],
    ["Logged at (IST)", "logged_ist"],
    ["Logged from", "source_of_log"],
    ["Called at (ISO)", "called_iso"],
  ],
};

export const STAGES_TAB: TabDef = {
  title: "Stage_History",
  mode: "append",
  columns: [
    ["ID", "id"],
    ["Changed at (IST)", "changed_ist"],
    ["Lead ID", "lead_id"],
    ["Lead name", "lead_name"],
    ["From stage", "from_stage"],
    ["To stage", "to_stage"],
    ["Reason", "reason"],
    ["Changed by", "changed_by"],
    ["Call ID", "call_id"],
    ["Changed at (ISO)", "changed_iso"],
  ],
};

export const USERS_TAB: TabDef = {
  title: "Users",
  mode: "upsert",
  columns: [
    ["User ID", "id"],
    ["Name", "name"],
    ["Email", "email"],
    ["Phone", "phone"],
    ["Role", "role"],
    ["Centres", "centres"],
    ["Active", "active"],
    ["Last sign-in (IST)", "last_login_ist"],
    ["Created (IST)", "created_ist"],
    ["Updated (ISO)", "updated_iso"],
  ],
};

export const ALL_TABS = [LEADS_TAB, CALLS_TAB, STAGES_TAB, USERS_TAB] as const;

/** Google rejects cells over 50,000 characters. */
export const MAX_CELL_CHARS = 50_000;

/** 1 → A, 26 → Z, 27 → AA. */
export function columnLetter(n: number): string {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

/** A1 reference with the tab name quoted: 'Stage_History'!A2 */
export const a1 = (tab: string, cell: string) => `'${tab.replace(/'/g, "''")}'!${cell}`;

export const headerRow = (tab: TabDef): string[] => tab.columns.map(([h]) => h);

export function toCell(v: unknown): Cell {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? v : "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (v instanceof Date) return v.toISOString();
  const s = String(v);
  return s.length > MAX_CELL_CHARS ? s.slice(0, MAX_CELL_CHARS - 1) + "…" : s;
}

export const toRow = (tab: TabDef, r: SheetRow): Cell[] => tab.columns.map(([, key]) => toCell(r[key]));

// ---------------------------------------------------------------------------
// Retry policy
// ---------------------------------------------------------------------------

/** After this many failed attempts an outbox row is marked failed (spec: 8). */
export const MAX_ATTEMPTS = 8;

/** Minutes to wait before retrying a row that failed `attempts` times: 1, 2, 4 … 64, capped at 2 h. */
export const retryDelayMinutes = (attempts: number) => Math.min(2 ** Math.max(attempts - 1, 0), 120);

/** Minutes the whole sync pauses after `failures` Google-side errors in a row: 1, 2, 4 … capped at 30. */
export const pauseMinutes = (failures: number) => Math.min(2 ** Math.max(failures - 1, 0), 30);
