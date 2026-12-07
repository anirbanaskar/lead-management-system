"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Phone, X } from "lucide-react";
import { toast } from "sonner";
import { ExportMenu, exportUrl } from "@/components/exports/export-menu";
import { ColorBadge, PriorityBadge } from "@/components/leads/badges";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import { useUrlState } from "@/lib/client/use-url-state";
import type { LeadListRow } from "@/lib/db/queries/leads";
import type { StageOption } from "@/lib/db/queries/taxonomy";
import { formatPhone, telLink } from "@/lib/domain/phone";
import { fmtDateTime, fmtRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { LeadSort } from "@/lib/validation/leads";

export function LeadsTable({
  rows,
  total,
  page,
  pageSize,
  sort,
  dir,
  canBulk,
  callers,
  stages,
  now,
}: {
  rows: LeadListRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: LeadSort;
  dir: "asc" | "desc";
  canBulk: boolean;
  callers: { id: string; name: string }[];
  stages: StageOption[];
  /** Server render time, so relative dates hydrate identically. */
  now: number;
}) {
  const router = useRouter();
  const { params, update, pending } = useUrlState();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  const ids = allMatching ?? [...selected];
  const pageIds = rows.map((r) => r.id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const pages = Math.max(1, Math.ceil(total / pageSize));

  const toggle = (id: string, on: boolean) => {
    setAllMatching(null);
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  };
  const clear = () => {
    setSelected(new Set());
    setAllMatching(null);
  };

  async function selectAllMatching() {
    try {
      const res = await apiFetch<{ ids: string[] }>(`/api/leads/ids?${params.toString()}`);
      setAllMatching(res.ids);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not select.");
    }
  }

  async function bulk(path: string, json: Record<string, unknown>, label: string) {
    setBusy(true);
    try {
      const res = await apiFetch<{ updated: number; leftUnassigned?: number }>(path, {
        json: { ...json, leadIds: ids },
      });
      toast.success(
        `${label}: ${res.updated} lead(s)${res.leftUnassigned ? `, ${res.leftUnassigned} had no Caller available` : ""}`,
      );
      clear();
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Bulk action failed.");
    } finally {
      setBusy(false);
    }
  }

  const onSort = (k: LeadSort, next: "asc" | "desc") => update({ sort: k, dir: next });

  return (
    <div className={cn("flex flex-col gap-3", pending && "opacity-70")}>
      {canBulk && ids.length > 0 && (
        <div className="bg-primary/5 border-primary/30 sticky top-16 z-10 flex flex-wrap items-center gap-2 rounded-lg border p-2 text-sm">
          <span className="px-1 font-medium">{ids.length} selected</span>
          {!allMatching && allOnPage && total > rows.length && (
            <Button variant="link" size="sm" onClick={selectAllMatching}>
              Select all {Math.min(total, 500)} matching
            </Button>
          )}
          <NativeSelect
            aria-label="Assign selected to"
            className="w-48"
            value=""
            disabled={busy}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "__rr") bulk("/api/leads/bulk/assign", { mode: "round_robin" }, "Shared round-robin");
              else if (v === "__none") bulk("/api/leads/bulk/assign", { mode: "unassign" }, "Moved to Unassigned");
              else if (v) bulk("/api/leads/bulk/assign", { mode: "user", userId: v }, "Assigned");
            }}
          >
            <option value="">Assign to…</option>
            <option value="__rr">Round-robin (by centre)</option>
            <option value="__none">Unassigned</option>
            {callers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Move selected to stage"
            className="w-48"
            value=""
            disabled={busy}
            onChange={(e) =>
              e.target.value && bulk("/api/leads/bulk/stage", { stageId: e.target.value }, "Stage changed")
            }
          >
            <option value="">Change stage…</option>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
          <ExportMenu
            size="sm"
            variant="ghost"
            label="Export selected"
            hint={allMatching ? "All matching leads" : `${ids.length} selected lead${ids.length === 1 ? "" : "s"}`}
            href={(format) =>
              // "All matching" is exported by filters (no id list in the URL, no 500 cap).
              exportUrl("/api/leads/export", params, format, allMatching ? undefined : { ids: ids.join(",") })
            }
          />
          <Button variant="ghost" size="sm" onClick={clear} className="ml-auto">
            <X aria-hidden /> Clear
          </Button>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="text-muted-foreground rounded-lg border p-10 text-center text-sm">
          No leads match these filters.
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden rounded-lg border md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  {canBulk && (
                    <TableHead className="w-10">
                      <Checkbox
                        aria-label="Select all on this page"
                        checked={allOnPage}
                        onCheckedChange={(v) => {
                          setAllMatching(null);
                          setSelected(v ? new Set(pageIds) : new Set());
                        }}
                      />
                    </TableHead>
                  )}
                  <SortHead sort={sort} dir={dir} onSort={onSort} k="name">
                    Lead
                  </SortHead>
                  <TableHead>Course</TableHead>
                  <SortHead sort={sort} dir={dir} onSort={onSort} k="stage">
                    Stage / last status
                  </SortHead>
                  <TableHead>Caller</TableHead>
                  <SortHead sort={sort} dir={dir} onSort={onSort} k="follow_up">
                    Follow-up
                  </SortHead>
                  <SortHead sort={sort} dir={dir} onSort={onSort} k="created">
                    Added
                  </SortHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow
                    key={r.id}
                    data-state={selected.has(r.id) || allMatching?.includes(r.id) ? "selected" : undefined}
                  >
                    {canBulk && (
                      <TableCell>
                        <Checkbox
                          aria-label={`Select ${r.fullName}`}
                          checked={selected.has(r.id) || !!allMatching?.includes(r.id)}
                          onCheckedChange={(v) => toggle(r.id, !!v)}
                        />
                      </TableCell>
                    )}
                    <TableCell className="max-w-64">
                      <Link href={`/leads/${r.id}`} className="font-medium hover:underline">
                        {r.fullName}
                      </Link>
                      <div className="text-muted-foreground flex items-center gap-2 text-xs">
                        <span>{formatPhone(r.phone)}</span>
                        <PriorityBadge priority={r.priority} showLabel={false} />
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">
                      <div>{r.programName ?? "—"}</div>
                      <div className="text-muted-foreground text-xs">
                        {[r.className, r.centreName].filter(Boolean).join(" · ")}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <ColorBadge color={r.stageColor}>{r.stageName}</ColorBadge>
                        {r.statusName && <span className="text-muted-foreground text-xs">{r.statusName}</span>}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">
                      {r.assigneeName ?? <span className="text-amber-600 dark:text-amber-400">Unassigned</span>}
                    </TableCell>
                    <TableCell className="text-sm">
                      {r.nextFollowUpAt ? (
                        <span
                          className={cn(
                            !r.isClosed && new Date(r.nextFollowUpAt).getTime() < now && "text-destructive font-medium",
                          )}
                          title={fmtDateTime(r.nextFollowUpAt)}
                        >
                          {fmtRelative(r.nextFollowUpAt, now)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-sm" title={fmtDateTime(r.createdAt)}>
                      {fmtRelative(r.createdAt, now)}
                      <div className="text-xs">{r.sourceName}</div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Mobile cards */}
          <ul className="flex flex-col gap-2 md:hidden">
            {rows.map((r) => (
              <li key={r.id} className="bg-card flex items-start gap-3 rounded-lg border p-3">
                {canBulk && (
                  <Checkbox
                    className="mt-1"
                    aria-label={`Select ${r.fullName}`}
                    checked={selected.has(r.id) || !!allMatching?.includes(r.id)}
                    onCheckedChange={(v) => toggle(r.id, !!v)}
                  />
                )}
                <Link href={`/leads/${r.id}`} className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{r.fullName}</span>
                    <PriorityBadge priority={r.priority} showLabel={false} />
                  </div>
                  <div className="text-muted-foreground truncate text-xs">
                    {[r.programName, r.className, r.centreName].filter(Boolean).join(" · ") || "No course yet"}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <ColorBadge color={r.stageColor}>{r.stageName}</ColorBadge>
                    {r.nextFollowUpAt && (
                      <span
                        className={cn(
                          "text-xs",
                          !r.isClosed && new Date(r.nextFollowUpAt).getTime() < now
                            ? "text-destructive font-medium"
                            : "text-muted-foreground",
                        )}
                      >
                        Follow-up {fmtRelative(r.nextFollowUpAt, now)}
                      </span>
                    )}
                    {!r.assigneeName && <span className="text-xs text-amber-600">Unassigned</span>}
                  </div>
                </Link>
                <Button
                  variant="outline"
                  size="icon-lg"
                  aria-label={`Call ${r.fullName}`}
                  render={<a href={telLink(r.phone)} />}
                >
                  <Phone />
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>
          {total === 0
            ? "0 leads"
            : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total} leads`}
        </span>
        <div className="flex items-center gap-2">
          <NativeSelect
            aria-label="Rows per page"
            className="w-24"
            value={String(pageSize)}
            onChange={(e) => update({ pageSize: e.target.value })}
          >
            <option value="25">25</option>
            <option value="50">50</option>
            <option value="100">100</option>
          </NativeSelect>
          <Button
            variant="outline"
            size="icon"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => update({ page: String(page - 1) })}
          >
            <ChevronLeft />
          </Button>
          <span>
            {page} / {pages}
          </span>
          <Button
            variant="outline"
            size="icon"
            aria-label="Next page"
            disabled={page >= pages}
            onClick={() => update({ page: String(page + 1) })}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
      {canBulk && <p className="sr-only">Select leads to assign them or change their stage in bulk.</p>}
    </div>
  );
}

function SortHead({
  k,
  sort,
  dir,
  onSort,
  children,
}: {
  k: LeadSort;
  sort: LeadSort;
  dir: "asc" | "desc";
  onSort: (k: LeadSort, next: "asc" | "desc") => void;
  children: React.ReactNode;
}) {
  const on = sort === k;
  const next = on && dir === "desc" ? "asc" : "desc";
  return (
    <TableHead aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : undefined}>
      <button
        type="button"
        className="hover:text-foreground inline-flex items-center gap-1"
        onClick={() => onSort(k, next)}
      >
        {children}
        {on &&
          (dir === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
      </button>
    </TableHead>
  );
}
