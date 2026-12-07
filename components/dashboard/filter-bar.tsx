"use client";

import { useState } from "react";
import { CalendarDays, Filter, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useUrlState } from "@/lib/client/use-url-state";
import {
  formatRange,
  GROUPINGS,
  PRESET_LABEL,
  RANGE_PRESETS,
  type DateRange,
  type Grouping,
  type RangePreset,
} from "@/lib/domain/date-range";
import { cn } from "@/lib/utils";

interface Opt {
  id: string;
  name: string;
}

const DIM_KEYS = ["centre", "class", "program", "source", "status", "stage", "caller"] as const;
const GROUP_LABEL: Record<Grouping, string> = { day: "Day", week: "Week", month: "Month" };

/** Global dashboard filters. Everything lives in the URL, so a view can be bookmarked and shared. */
export function DashboardFilterBar({
  preset,
  range,
  previous,
  group,
  options,
  showCaller,
}: {
  preset: RangePreset;
  range: DateRange;
  previous: DateRange;
  group: Grouping;
  options: {
    centres: Opt[];
    classes: Opt[];
    programs: Opt[];
    sources: Opt[];
    statuses: Opt[];
    stages: Opt[];
    callers: Opt[];
  };
  showCaller: boolean;
}) {
  const { params, update, pending } = useUrlState();
  const activeDims = DIM_KEYS.filter((k) => params.get(k)).length;
  const [open, setOpen] = useState(activeDims > 0);

  const setPreset = (p: RangePreset) => {
    if (p === "custom") update({ range: p, from: range.from, to: range.to });
    else update({ range: p, from: null, to: null });
  };
  const setCustom = (k: "from" | "to", v: string) => {
    if (!v) return;
    update({ range: "custom", from: k === "from" ? v : range.from, to: k === "to" ? v : range.to });
  };

  const select = (key: (typeof DIM_KEYS)[number], label: string, list: Opt[]) => {
    const value = params.get(key) ?? "";
    const multi = value.includes(",");
    return (
      <div className="flex flex-col gap-1">
        <Label htmlFor={`d-${key}`} className="text-muted-foreground text-xs">
          {label}
        </Label>
        <NativeSelect
          id={`d-${key}`}
          value={multi ? "__multi" : value}
          onChange={(e) => update({ [key]: e.target.value || null })}
        >
          <option value="">All</option>
          {multi && <option value="__multi">Several selected</option>}
          {list.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </NativeSelect>
      </div>
    );
  };

  return (
    <div className={cn("flex flex-col gap-3", pending && "opacity-70 transition-opacity")} aria-busy={pending}>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-40 flex-col gap-1">
          <Label htmlFor="d-range" className="text-muted-foreground text-xs">
            Period
          </Label>
          <NativeSelect id="d-range" value={preset} onChange={(e) => setPreset(e.target.value as RangePreset)}>
            {RANGE_PRESETS.map((p) => (
              <option key={p} value={p}>
                {PRESET_LABEL[p]}
              </option>
            ))}
          </NativeSelect>
        </div>
        {preset === "custom" && (
          <>
            <div className="flex flex-col gap-1">
              <Label htmlFor="d-from" className="text-muted-foreground text-xs">
                From
              </Label>
              <Input
                id="d-from"
                type="date"
                className="h-10"
                value={range.from}
                max={range.to}
                onChange={(e) => setCustom("from", e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="d-to" className="text-muted-foreground text-xs">
                To
              </Label>
              <Input
                id="d-to"
                type="date"
                className="h-10"
                value={range.to}
                min={range.from}
                onChange={(e) => setCustom("to", e.target.value)}
              />
            </div>
          </>
        )}
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs" id="d-group-label">
            Group by
          </span>
          <div className="flex h-10 rounded-lg border p-0.5" role="radiogroup" aria-labelledby="d-group-label">
            {GROUPINGS.map((g) => (
              <button
                key={g}
                type="button"
                role="radio"
                aria-checked={group === g}
                onClick={() => update({ group: g })}
                className={cn(
                  "rounded-md px-3 text-sm transition-colors",
                  group === g ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                )}
              >
                {GROUP_LABEL[g]}
              </button>
            ))}
          </div>
        </div>
        <Button variant="outline" className="h-10" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <Filter aria-hidden /> Filters{activeDims ? ` (${activeDims})` : ""}
        </Button>
        {activeDims > 0 && (
          <Button
            variant="ghost"
            className="h-10"
            onClick={() => update(Object.fromEntries(DIM_KEYS.map((k) => [k, null])))}
          >
            <X aria-hidden /> Clear
          </Button>
        )}
      </div>

      <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
        <CalendarDays className="size-4 shrink-0" aria-hidden />
        <span>
          <span className="text-foreground font-medium">{formatRange(range)}</span> · compared with{" "}
          {formatRange(previous)}
        </span>
      </p>

      {open && (
        <div className="bg-muted/30 grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4">
          {options.centres.length > 1 && select("centre", "Centre", options.centres)}
          {select("program", "Program", options.programs)}
          {select("class", "Class", options.classes)}
          {select("source", "Source", options.sources)}
          {showCaller && select("caller", "Caller", options.callers)}
          {select("stage", "Current stage", options.stages)}
          {select("status", "Status", options.statuses)}
        </div>
      )}
    </div>
  );
}
