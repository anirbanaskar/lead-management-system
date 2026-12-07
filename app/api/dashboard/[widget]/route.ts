import { route } from "@/lib/api";
import { notFound } from "@/lib/errors";
import { toCsv } from "@/lib/import/csv";
import { EXPORT_WIDGETS, formatValue, loadWidgetTable, type ExportWidget } from "@/lib/services/dashboard";
import { dashboardQuerySchema, toDashboardFilters } from "@/lib/validation/dashboard";

/**
 * One dashboard table as CSV, with the same filters as the page:
 *   GET /api/dashboard/counsellors?range=last_month&centre=…
 * Widgets: stages, counsellors, call-statuses, follow-ups, source, program, class, centre, campaign.
 * Exports are for Admins and the Super Admin only.
 */
export const GET = route(
  { auth: ["super_admin", "admin"], query: dashboardQuerySchema },
  async ({ user, params, query }) => {
    const widget = String(params.widget) as ExportWidget;
    if (!EXPORT_WIDGETS.includes(widget)) throw notFound("Unknown dashboard table.");
    const f = toDashboardFilters(query, new Date());
    const table = await loadWidgetTable(user, f, widget);
    if (!table) throw notFound("Unknown dashboard table.");

    const csv = toCsv([
      table.columns.map((c) => (c.format === "pct" ? `${c.label.replace(/ %$/, "")} (%)` : c.label)),
      ...table.rows.map((r) => table.columns.map((c) => formatValue(r.cells[c.key]?.v ?? null, c.format))),
    ]);
    const fileName = `dashboard-${widget}-${f.range.from}-to-${f.range.to}.csv`;
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${fileName}"`,
        "cache-control": "no-store",
      },
    });
  },
);
