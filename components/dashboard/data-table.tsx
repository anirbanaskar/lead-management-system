"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { fmtValue } from "@/components/dashboard/format";
import type { TableModel } from "@/lib/services/dashboard";
import { cn } from "@/lib/utils";

/**
 * Sortable dashboard table. Every number with an `href` opens the matching lead list.
 * A row with id "_total" stays at the bottom.
 */
export function DataTable({
  table,
  initialSort,
  empty = "No data for this period.",
  caption,
}: {
  table: TableModel;
  initialSort?: { key: string; dir: "asc" | "desc" };
  empty?: string;
  caption?: string;
}) {
  const [sort, setSort] = useState(initialSort ?? null);

  const rows = useMemo(() => {
    const body = table.rows.filter((r) => r.id !== "_total");
    const total = table.rows.filter((r) => r.id === "_total");
    if (sort) {
      const dir = sort.dir === "asc" ? 1 : -1;
      body.sort((a, b) => {
        const x = a.cells[sort.key]?.v ?? null;
        const y = b.cells[sort.key]?.v ?? null;
        if (x === y) return 0;
        if (x === null) return 1; // blanks last either way
        if (y === null) return -1;
        if (typeof x === "number" && typeof y === "number") return (x - y) * dir;
        return String(x).localeCompare(String(y), "en-IN", { sensitivity: "base" }) * dir;
      });
    }
    return [...body, ...total];
  }, [table.rows, sort]);

  if (table.rows.filter((r) => r.id !== "_total").length === 0) {
    return <p className="text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm">{empty}</p>;
  }

  const toggle = (key: string, isText: boolean) =>
    setSort((s) =>
      s?.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: isText ? "asc" : "desc" },
    );

  return (
    <div className="relative w-full overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="bg-muted/40">
          <tr className="border-b">
            {table.columns.map((c, i) => {
              const active = sort?.key === c.key;
              const Icon = active ? (sort.dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                  className={cn(
                    "px-3 py-2 font-medium whitespace-nowrap",
                    c.format === "text" ? "text-left" : "text-right",
                    i === 0 && "bg-muted/40 sticky left-0 z-10",
                  )}
                >
                  <button
                    type="button"
                    title={c.hint}
                    onClick={() => toggle(c.key, c.format === "text")}
                    className={cn(
                      "hover:text-foreground inline-flex items-center gap-1",
                      active ? "text-foreground" : "text-muted-foreground",
                      c.format !== "text" && "flex-row-reverse",
                    )}
                  >
                    {c.label}
                    <Icon className="size-3 opacity-60" aria-hidden />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const isTotal = r.id === "_total";
            return (
              <tr key={r.id} className={cn("border-b last:border-0", isTotal && "bg-muted/30 font-medium")}>
                {table.columns.map((c, i) => {
                  const cell = r.cells[c.key];
                  const text = fmtValue(cell?.v ?? null, c.format);
                  const zero = cell?.v === 0;
                  return (
                    <td
                      key={c.key}
                      className={cn(
                        "px-3 py-2 whitespace-nowrap tabular-nums",
                        c.format === "text" ? "text-left" : "text-right",
                        i === 0 && "bg-background sticky left-0 z-10 max-w-56 truncate",
                        i === 0 && isTotal && "bg-muted",
                        zero && "text-muted-foreground",
                        cell?.tone === "warn" && "text-amber-600 dark:text-amber-400",
                        cell?.tone === "bad" && "font-medium text-red-600 dark:text-red-400",
                      )}
                      title={i === 0 && typeof cell?.v === "string" ? cell.v : undefined}
                    >
                      {cell?.href ? (
                        <Link href={cell.href} className="underline-offset-4 hover:underline">
                          {text}
                        </Link>
                      ) : (
                        text
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
