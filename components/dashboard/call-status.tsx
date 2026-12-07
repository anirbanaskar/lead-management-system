import Link from "next/link";
import { DataTable } from "@/components/dashboard/data-table";
import { fmtValue } from "@/components/dashboard/format";
import type { CallStatusView } from "@/lib/services/dashboard";

const CATEGORY_COLOR: Record<string, string> = {
  positive: "#16a34a",
  neutral: "#0ea5e9",
  not_connected: "#94a3b8",
  negative: "#f97316",
  invalid: "#dc2626",
};

/** Calls in the period by status, stacked by category; per Caller for Admins. */
export function CallStatusBreakdown({ view }: { view: CallStatusView }) {
  if (view.total === 0) {
    return (
      <p className="text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm">
        No calls were logged in this period.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex h-3 overflow-hidden rounded-full" role="img" aria-label="Calls by category">
          {view.categories.map((c) => (
            <div
              key={c.category}
              style={{ width: `${c.pct}%`, background: CATEGORY_COLOR[c.category] ?? "#64748b" }}
              title={`${c.label}: ${fmtValue(c.n, "int")} (${fmtValue(c.pct, "pct")})`}
            />
          ))}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {view.categories.map((c) => (
            <li key={c.category} className="flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-full"
                style={{ background: CATEGORY_COLOR[c.category] ?? "#64748b" }}
                aria-hidden
              />
              {c.label} <span className="text-muted-foreground tabular-nums">{fmtValue(c.pct, "pct")}</span>
            </li>
          ))}
        </ul>
      </div>

      <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border text-sm">
        {view.statuses.map((s) => (
          <li key={s.id}>
            <Link href={s.href} className="hover:bg-muted/40 flex items-center gap-2 px-3 py-2">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: s.color }} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              <span className="font-medium tabular-nums">{fmtValue(s.n, "int")}</span>
              <span className="text-muted-foreground w-12 text-right text-xs tabular-nums">
                {fmtValue(s.pct, "pct")}
              </span>
            </Link>
          </li>
        ))}
      </ul>

      {view.perCaller && view.perCaller.rows.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">By Caller</h3>
          <p className="text-muted-foreground text-xs">
            Red shares are well above the team’s (10+ calls) — worth a look for Callers marking too many leads junk or
            not reachable.
          </p>
          <DataTable table={view.perCaller} caption="Call outcomes by Caller" />
        </div>
      )}
    </div>
  );
}
