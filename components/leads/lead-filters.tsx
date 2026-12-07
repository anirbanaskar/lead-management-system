"use client";

import { useEffect, useState } from "react";
import { Filter, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useUrlState } from "@/lib/client/use-url-state";
import type { Lookups } from "@/lib/db/queries/taxonomy";
import { cn } from "@/lib/utils";

const FILTER_KEYS = [
  "q",
  "centre",
  "class",
  "program",
  "status",
  "stage",
  "source",
  "owner",
  "priority",
  "followUp",
  "neverCalled",
  "state",
  "from",
  "to",
] as const;

const QUICK = [
  { label: "Overdue", set: { followUp: "overdue" } },
  { label: "Due today", set: { followUp: "today" } },
  { label: "Never called", set: { neverCalled: "1" } },
  { label: "Open", set: { state: "open" } },
  { label: "Closed", set: { state: "closed" } },
] as const;

export function LeadFilters({
  lookups,
  callers,
  showOwner,
}: {
  lookups: Lookups;
  callers: { id: string; name: string }[];
  showOwner: boolean;
}) {
  const { params, update, pending } = useUrlState();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [open, setOpen] = useState(false);
  const get = (k: string) => params.get(k) ?? "";
  const activeCount = FILTER_KEYS.filter((k) => k !== "q" && params.get(k)).length;

  // Debounced search into the URL.
  useEffect(() => {
    if (q === (params.get("q") ?? "")) return;
    const t = setTimeout(() => update({ q: q.trim() || null }, { replace: true }), 350);
    return () => clearTimeout(t);
  }, [q, params, update]);

  const select = (key: string, label: string, options: { id: string; name: string }[], extra?: React.ReactNode) => {
    const value = get(key);
    const multi = value.includes(",");
    return (
      <div className="flex flex-col gap-1">
        <Label htmlFor={`f-${key}`} className="text-muted-foreground text-xs">
          {label}
        </Label>
        <NativeSelect
          id={`f-${key}`}
          value={multi ? "__multi" : value}
          onChange={(e) => update({ [key]: e.target.value || null })}
        >
          <option value="">All</option>
          {multi && <option value="__multi">Several selected</option>}
          {extra}
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </NativeSelect>
      </div>
    );
  };

  return (
    <div className={cn("flex flex-col gap-3", pending && "opacity-80")}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-sm">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Name, mobile or email"
            aria-label="Search leads"
            className="h-10 pl-9"
          />
        </div>
        <Button variant="outline" className="h-10" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <Filter aria-hidden /> Filters{activeCount ? ` (${activeCount})` : ""}
        </Button>
        {activeCount > 0 && (
          <Button
            variant="ghost"
            className="h-10"
            onClick={() => update(Object.fromEntries(FILTER_KEYS.filter((k) => k !== "q").map((k) => [k, null])))}
          >
            <X aria-hidden /> Clear
          </Button>
        )}
      </div>

      <div
        className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:px-0"
        role="group"
        aria-label="Quick filters"
      >
        {QUICK.map((chip) => {
          const [k, v] = Object.entries(chip.set)[0];
          const on = get(k) === v;
          return (
            <button
              key={chip.label}
              type="button"
              aria-pressed={on}
              onClick={() => update({ [k]: on ? null : v })}
              className={cn(
                "h-8 shrink-0 rounded-full border px-3 text-sm whitespace-nowrap transition-colors",
                on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {open && (
        <div className="bg-muted/30 grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4">
          {select("centre", "Centre", lookups.centres)}
          {select("program", "Program", lookups.programs)}
          {select("class", "Class", lookups.classes)}
          {select("source", "Source / form", lookups.sources)}
          {select("stage", "Stage", lookups.stages)}
          {select("status", "Last status", lookups.statuses)}
          {showOwner && select("owner", "Caller", callers, <option value="unassigned">Unassigned</option>)}
          <div className="flex flex-col gap-1">
            <Label htmlFor="f-priority" className="text-muted-foreground text-xs">
              Priority
            </Label>
            <NativeSelect
              id="f-priority"
              value={get("priority")}
              onChange={(e) => update({ priority: e.target.value || null })}
            >
              <option value="">All</option>
              <option value="hot">Hot</option>
              <option value="warm">Warm</option>
              <option value="cold">Cold</option>
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="f-followUp" className="text-muted-foreground text-xs">
              Follow-up
            </Label>
            <NativeSelect
              id="f-followUp"
              value={get("followUp")}
              onChange={(e) => update({ followUp: e.target.value || null })}
            >
              <option value="">Any</option>
              <option value="overdue">Overdue</option>
              <option value="today">Due today</option>
              <option value="upcoming">Later</option>
              <option value="none">None set</option>
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="f-from" className="text-muted-foreground text-xs">
              Created from
            </Label>
            <Input
              id="f-from"
              type="date"
              value={get("from")}
              onChange={(e) => update({ from: e.target.value || null })}
              className="h-10"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="f-to" className="text-muted-foreground text-xs">
              Created to
            </Label>
            <Input
              id="f-to"
              type="date"
              value={get("to")}
              onChange={(e) => update({ to: e.target.value || null })}
              className="h-10"
            />
          </div>
        </div>
      )}
    </div>
  );
}
