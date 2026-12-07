import "server-only";
import { scopeFor } from "@/lib/auth/roles";
import type { SessionUser } from "@/lib/auth/session";
import { db } from "@/lib/db/pool";
import { writeAudit } from "@/lib/db/queries/audit";
import { listCallIds, resolveCallRange } from "@/lib/db/queries/calls-report";
import { listLeadIdsForExport } from "@/lib/db/queries/leads";
import { enforceRateLimit } from "@/lib/db/queries/rate-limits";
import { rowsByIds } from "@/lib/db/queries/sheets";
import { badRequest } from "@/lib/errors";
import { chunked, EXPORT_MAX_ROWS, exportResponse, istDateStamp, type ExportFormat } from "@/lib/exports/stream";
import { CALLS_TAB, headerRow, LEADS_TAB, toRow, type TabDef } from "@/lib/integrations/sheets/tabs";
import type { CallFilters } from "@/lib/validation/calls";
import type { LeadFilters } from "@/lib/validation/leads";

/**
 * Lead list and calls report downloads (Admins and the Super Admin; the routes enforce roles).
 * Same columns as the Google Sheets backup tabs, so a download and the sheet line up.
 * Every export is rate-limited and written to the audit log (who, what, how many rows).
 */

const CHUNK = 1000;

function widths(tab: TabDef): number[] {
  return tab.columns.map(([h, key]) =>
    /remark/i.test(key) ? 48 : /name|email|campaign|adset|ad_name|form/i.test(key) ? 26 : Math.max(12, h.length + 3),
  );
}

async function guard(user: SessionUser): Promise<void> {
  // Exports are heavy and are the easiest way to walk off with the database: 20 per 10 minutes.
  await enforceRateLimit(`export:${user.id}`, 20, 600);
}

function tooMany(what: string): never {
  throw badRequest(
    `More than ${EXPORT_MAX_ROWS.toLocaleString("en-IN")} ${what} match. Narrow the filters (for example a date range or a centre) and export in parts.`,
  );
}

export async function exportLeads(
  user: SessionUser,
  f: LeadFilters,
  only: string[] | null,
  format: ExportFormat,
  ip: string | null,
): Promise<Response> {
  await guard(user);
  const ids = await listLeadIdsForExport(scopeFor(user), f, only, EXPORT_MAX_ROWS + 1);
  if (ids.length > EXPORT_MAX_ROWS) tooMany("leads");

  await writeAudit(db, {
    actorId: user.id,
    entityType: "lead",
    action: "export",
    diff: { format, rows: ids.length, selection: only ? "selected" : "filters", filters: describeLeadFilters(f) },
    ip,
  });

  return exportResponse({
    format,
    fileBase: `leads-${istDateStamp()}`,
    sheetName: "Leads",
    header: headerRow(LEADS_TAB),
    widths: widths(LEADS_TAB),
    chunks: () =>
      chunked(ids, CHUNK, async (c) => {
        const m = await rowsByIds("lead", c);
        return c.filter((id) => m.has(id)).map((id) => toRow(LEADS_TAB, m.get(id)!));
      }),
  });
}

export async function exportCalls(
  user: SessionUser,
  f: CallFilters,
  format: ExportFormat,
  ip: string | null,
): Promise<Response> {
  await guard(user);
  const range = resolveCallRange(f, istDateStamp());
  const ids = await listCallIds(scopeFor(user), f, range, EXPORT_MAX_ROWS + 1);
  if (ids.length > EXPORT_MAX_ROWS) tooMany("calls");

  await writeAudit(db, {
    actorId: user.id,
    entityType: "call",
    action: "export",
    diff: {
      format,
      rows: ids.length,
      filters: { ...range, by: f.by, centre: f.centre, status: f.status, connected: f.connected ?? null },
    },
    ip,
  });

  return exportResponse({
    format,
    fileBase: `calls-${range.from}-to-${range.to}`,
    sheetName: "Calls",
    header: headerRow(CALLS_TAB),
    widths: widths(CALLS_TAB),
    chunks: () =>
      chunked(ids, CHUNK, async (c) => {
        const m = await rowsByIds("call", c);
        return c.filter((id) => m.has(id)).map((id) => toRow(CALLS_TAB, m.get(id)!));
      }),
  });
}

/** Only the filters that are set, for the audit log. */
function describeLeadFilters(f: LeadFilters): Record<string, unknown> {
  const skip = new Set(["page", "pageSize", "sort", "dir"]);
  return Object.fromEntries(
    Object.entries(f).filter(
      ([k, v]) =>
        !skip.has(k) && v !== undefined && v !== false && !(Array.isArray(v) && v.length === 0) && v !== "all",
    ),
  );
}
