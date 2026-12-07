import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { fmtChange, fmtValue } from "@/components/dashboard/format";
import type { KpiCard } from "@/lib/services/dashboard";
import { cn } from "@/lib/utils";

/** KPI cards with % change vs the previous equivalent period. Each card opens its leads. */
export function KpiGrid({ cards, previousLabel }: { cards: KpiCard[]; previousLabel: string }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
      {cards.map((c) => (
        <KpiTile key={c.key} card={c} previousLabel={previousLabel} />
      ))}
    </div>
  );
}

function KpiTile({ card: c, previousLabel }: { card: KpiCard; previousLabel: string }) {
  const good = c.change === null || c.change === 0 ? null : c.change > 0 === c.goodWhenUp;
  const Icon = c.change === null || c.change === 0 ? Minus : c.change > 0 ? ArrowUpRight : ArrowDownRight;
  const body = (
    <>
      <div className="text-muted-foreground text-xs font-medium sm:text-sm">{c.label}</div>
      <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{fmtValue(c.value, c.format)}</div>
      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs">
        {c.change === null ? (
          <span className="text-muted-foreground">
            {c.previous === null || c.previous === 0 ? "No data before" : "—"}
          </span>
        ) : (
          <span
            className={cn(
              "inline-flex items-center font-medium tabular-nums",
              good === true && "text-green-600 dark:text-green-400",
              good === false && "text-red-600 dark:text-red-400",
              good === null && "text-muted-foreground",
            )}
            title={`Previous period (${previousLabel}): ${fmtValue(c.previous, c.format)}`}
          >
            <Icon className="size-3.5" aria-hidden />
            {fmtChange(c.change, c.format)}
          </span>
        )}
        {c.change !== null && <span className="text-muted-foreground">vs {fmtValue(c.previous, c.format)}</span>}
      </div>
      {c.hint && <div className="text-muted-foreground mt-1 line-clamp-2 text-xs">{c.hint}</div>}
    </>
  );
  const cls = "bg-card text-card-foreground flex flex-col rounded-xl border p-3 sm:p-4";
  return c.href ? (
    <Link href={c.href} className={cn(cls, "hover:border-primary/50 hover:bg-muted/30 transition-colors")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
