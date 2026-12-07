"use client";

import { useMemo, useState } from "react";
import { Check, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import type { StatusOption } from "@/lib/db/queries/taxonomy";
import { STATUS_CATEGORIES, STATUS_CATEGORY_LABEL, type StatusCategory } from "@/lib/taxonomy";
import { cn } from "@/lib/utils";

/** Big, colour-coded tap targets grouped by category, with search. */
export function StatusPicker({
  statuses,
  value,
  onChange,
  invalid,
}: {
  statuses: StatusOption[];
  value: string | null;
  onChange: (id: string) => void;
  invalid?: boolean;
}) {
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    const term = q.trim().toLowerCase();
    return STATUS_CATEGORIES.map((cat) => ({
      cat,
      items: statuses.filter((s) => s.category === cat && (!term || s.name.toLowerCase().includes(term))),
    })).filter((g) => g.items.length > 0);
  }, [statuses, q]);

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
          aria-hidden
        />
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search statuses"
          aria-label="Search call statuses"
          className="h-10 pl-9"
        />
      </div>
      <div
        role="radiogroup"
        aria-label="Call status"
        aria-invalid={invalid}
        className={cn("flex flex-col gap-3", invalid && "ring-destructive/40 rounded-lg ring-2 ring-offset-2")}
      >
        {groups.length === 0 && <p className="text-muted-foreground text-sm">No status matches “{q}”.</p>}
        {groups.map(({ cat, items }) => (
          <section key={cat} aria-label={STATUS_CATEGORY_LABEL[cat as StatusCategory]}>
            <h4 className="text-muted-foreground mb-1.5 text-xs font-semibold tracking-wide uppercase">
              {STATUS_CATEGORY_LABEL[cat as StatusCategory]}
            </h4>
            <div className="grid grid-cols-2 gap-2">
              {items.map((s) => {
                const on = value === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => onChange(s.id)}
                    className={cn(
                      "flex min-h-12 items-center gap-2 rounded-lg border-2 px-3 py-2 text-left text-sm font-medium transition-colors",
                      "focus-visible:ring-ring/50 outline-none focus-visible:ring-3",
                      on ? "text-foreground" : "hover:bg-muted",
                    )}
                    style={{
                      borderColor: on ? s.color : `${s.color}55`,
                      backgroundColor: on ? `${s.color}22` : undefined,
                    }}
                  >
                    <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} aria-hidden />
                    <span className="min-w-0 flex-1 leading-tight">{s.name}</span>
                    {on && <Check className="size-4 shrink-0" aria-hidden />}
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
