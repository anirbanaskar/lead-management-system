"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Loader2, Search } from "lucide-react";
import { ColorBadge } from "@/components/leads/badges";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/client/api-fetch";
import type { SearchHit } from "@/lib/db/queries/leads";
import { formatPhone } from "@/lib/domain/phone";
import { cn } from "@/lib/utils";

/**
 * Header search on every page: name, mobile (any format / partial digits) or email.
 * Results appear as you type (debounced) and respect the signed-in user's scope.
 * Enter with nothing highlighted opens the full lead list filtered by the text.
 */
export function GlobalSearch() {
  const router = useRouter();
  const listId = useId();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(-1);
  const boxRef = useRef<HTMLDivElement>(null);

  function onChange(value: string) {
    setQ(value);
    const searchable = value.trim().length >= 2;
    setLoading(searchable);
    if (!searchable) setHits([]);
  }

  // Debounced fetch; state resets happen in onChange so the effect only syncs with the server.
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await apiFetch<{ results: SearchHit[] }>(`/api/search?q=${encodeURIComponent(term)}`, {
          signal: ctrl.signal,
        });
        setHits(res.results);
        setActive(-1);
        setOpen(true);
      } catch {
        /* aborted or offline: keep the previous results */
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  // Close when clicking outside.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  function go(path: string) {
    setOpen(false);
    setQ("");
    router.push(path);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, hits.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0 && hits[active]) go(`/leads/${hits[active].id}`);
      else if (q.trim().length >= 2) go(`/leads?q=${encodeURIComponent(q.trim())}`);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  const showPanel = open && q.trim().length >= 2;

  return (
    <div ref={boxRef} className="relative min-w-0 flex-1 sm:max-w-md">
      <Search
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
        aria-hidden
      />
      <Input
        type="search"
        role="combobox"
        aria-expanded={showPanel}
        aria-controls={listId}
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        aria-autocomplete="list"
        aria-label="Search leads by name, mobile or email"
        placeholder="Search name, mobile or email"
        value={q}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => hits.length && setOpen(true)}
        onKeyDown={onKeyDown}
        className="h-10 pr-9 pl-9"
        autoComplete="off"
      />
      {loading && (
        <Loader2
          className="text-muted-foreground absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin"
          aria-hidden
        />
      )}
      {showPanel && (
        <div className="bg-popover text-popover-foreground absolute top-full right-0 left-0 z-50 mt-1 overflow-hidden rounded-lg border shadow-lg sm:right-auto sm:w-[28rem]">
          <ul id={listId} role="listbox" aria-label="Matching leads" className="max-h-[60dvh] overflow-y-auto py-1">
            {hits.length === 0 && !loading && (
              <li className="text-muted-foreground px-3 py-3 text-sm">No matching leads.</li>
            )}
            {hits.map((h, i) => (
              <li
                key={h.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  go(`/leads/${h.id}`);
                }}
                className={cn("flex cursor-pointer items-center gap-3 px-3 py-2", i === active && "bg-muted")}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{h.fullName}</div>
                  <div className="text-muted-foreground truncate text-xs">
                    {formatPhone(h.phone)}
                    {h.email ? ` · ${h.email}` : ""}
                  </div>
                  <div className="text-muted-foreground truncate text-xs">
                    {[h.programName, h.centreName, h.assigneeName ?? "Unassigned"].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <ColorBadge color={h.stageColor}>{h.stageName}</ColorBadge>
              </li>
            ))}
          </ul>
          {hits.length > 0 && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                go(`/leads?q=${encodeURIComponent(q.trim())}`);
              }}
              className="text-primary hover:bg-muted w-full border-t px-3 py-2 text-left text-sm font-medium"
            >
              See all results in Leads
            </button>
          )}
        </div>
      )}
    </div>
  );
}
