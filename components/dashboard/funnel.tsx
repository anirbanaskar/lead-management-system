import Link from "next/link";
import { fmtValue } from "@/components/dashboard/format";
import type { DashboardData } from "@/lib/services/dashboard";

/** Cohort funnel: leads created in the period, by the furthest stage each has reached. */
export function Funnel({ funnel }: { funnel: DashboardData["funnel"] }) {
  const max = Math.max(1, funnel.total);
  if (funnel.total === 0) {
    return (
      <p className="text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm">
        No leads were created in this period.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <ol className="flex flex-col gap-1.5">
        {funnel.steps.map((s, i) => (
          <li key={s.id}>
            <Link href={s.href} className="group hover:bg-muted/50 -mx-1.5 block rounded-md px-1.5 py-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="truncate">{s.name}</span>
                <span className="shrink-0 tabular-nums">
                  <span className="font-medium group-hover:underline">{fmtValue(s.n, "int")}</span>
                  {i > 0 && (
                    <span className="text-muted-foreground ml-1.5 text-xs" title="Conversion from the stage above">
                      {fmtValue(s.pctOfPrev, "pct")}
                    </span>
                  )}
                </span>
              </div>
              <div className="bg-muted mt-1 h-2 overflow-hidden rounded-full">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${Math.max(s.n ? 1.5 : 0, (s.n / max) * 100)}%`, background: s.color }}
                />
              </div>
            </Link>
          </li>
        ))}
      </ol>
      <div className="text-muted-foreground flex flex-wrap justify-between gap-2 border-t pt-2 text-xs">
        <Link href={funnel.totalHref} className="hover:text-foreground hover:underline">
          {fmtValue(funnel.total, "int")} leads created
        </Link>
        {funnel.lostHref ? (
          <Link href={funnel.lostHref} className="hover:text-foreground hover:underline">
            {fmtValue(funnel.lost, "int")} lost so far
          </Link>
        ) : null}
      </div>
    </div>
  );
}
