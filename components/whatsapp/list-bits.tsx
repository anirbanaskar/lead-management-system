import Link from "next/link";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Server-rendered filter chips, search box and pager for the WhatsApp report pages (state lives in the URL). */

type Params = Record<string, string | number | undefined>;

export function hrefWith(base: Params, patch: Params): string {
  const merged = { ...base, ...patch };
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(merged)) {
    if (v === undefined || v === "" || (k === "page" && Number(v) === 1) || (k === "show" && v === "all")) continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "?";
}

export function FilterChips<T extends string>({
  label,
  options,
  current,
  params,
  counts,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  current: T;
  params: Params;
  counts?: Partial<Record<T, number>>;
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const active = o.value === current;
        const n = counts?.[o.value];
        return (
          <Link
            key={o.value}
            href={hrefWith(params, { show: o.value, page: 1 })}
            aria-current={active ? "true" : undefined}
            scroll={false}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium",
              active ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted text-muted-foreground",
            )}
          >
            {o.label}
            {n !== undefined && (
              <span className={cn("tabular-nums", active ? "opacity-80" : "text-muted-foreground/80")}>
                {n.toLocaleString("en-IN")}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

export function SearchBox({
  q,
  placeholder,
  keep,
}: {
  q: string | undefined;
  placeholder: string;
  /** Other URL params to keep when searching (page resets). */
  keep: Params;
}) {
  return (
    <form className="flex gap-2" action="" role="search">
      {Object.entries(keep).map(([k, v]) =>
        v === undefined || v === "" || k === "page" || k === "q" ? null : (
          <input key={k} type="hidden" name={k} value={String(v)} />
        ),
      )}
      <input
        name="q"
        defaultValue={q ?? ""}
        placeholder={placeholder}
        aria-label={placeholder}
        className="border-input h-9 w-full max-w-64 min-w-0 rounded-md border bg-transparent px-3 text-sm"
      />
      <Button type="submit" variant="outline" size="sm" className="h-9">
        <Search aria-hidden /> Search
      </Button>
    </form>
  );
}

export function Pager({
  page,
  pageSize,
  total,
  params,
  noun,
}: {
  page: number;
  pageSize: number;
  total: number;
  params: Params;
  noun: [string, string];
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-sm">
      <span>
        {total.toLocaleString("en-IN")} {total === 1 ? noun[0] : noun[1]}
      </span>
      {pages > 1 && (
        <div className="flex items-center gap-2">
          {page > 1 && (
            <Button variant="outline" size="sm" render={<Link href={hrefWith(params, { page: page - 1 })} />}>
              Previous
            </Button>
          )}
          <span>
            Page {page} of {pages.toLocaleString("en-IN")}
          </span>
          {page < pages && (
            <Button variant="outline" size="sm" render={<Link href={hrefWith(params, { page: page + 1 })} />}>
              Next
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
