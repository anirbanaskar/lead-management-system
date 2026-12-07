"use client";

import { useState } from "react";
import { Download, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ApiError } from "@/lib/client/api-fetch";
import { downloadFile } from "@/lib/client/download";

/**
 * "Export" button with CSV / Excel choices. `href(format)` builds the export URL from the
 * current filters (or selection) at click time.
 */
export function ExportMenu({
  href,
  label = "Export",
  hint,
  size = "lg",
  variant = "outline",
}: {
  href: (format: "csv" | "xlsx") => string;
  label?: string;
  hint?: string;
  size?: "sm" | "lg" | "default";
  variant?: "outline" | "ghost" | "secondary";
}) {
  const [busy, setBusy] = useState(false);

  async function run(format: "csv" | "xlsx") {
    setBusy(true);
    const t = toast.loading("Preparing the file…");
    try {
      const name = await downloadFile(href(format));
      toast.success(`Downloaded ${name}`, { id: t });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Download failed.", { id: t });
    } finally {
      setBusy(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={busy}
        render={
          <Button variant={variant} size={size}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
            {label}
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-56">
        {hint && (
          <DropdownMenuGroup>
            <DropdownMenuLabel className="text-xs font-normal">{hint}</DropdownMenuLabel>
          </DropdownMenuGroup>
        )}
        <DropdownMenuItem onClick={() => run("xlsx")}>
          <FileSpreadsheet aria-hidden /> Excel (.xlsx)
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => run("csv")}>
          <FileText aria-hidden /> CSV
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Builds `/api/…/export?<current URL filters>&format=…`, dropping paging. */
export function exportUrl(
  base: string,
  params: URLSearchParams,
  format: "csv" | "xlsx",
  extra?: Record<string, string>,
) {
  const p = new URLSearchParams(params.toString());
  p.delete("page");
  p.delete("pageSize");
  for (const [k, v] of Object.entries(extra ?? {})) p.set(k, v);
  p.set("format", format);
  return `${base}?${p.toString()}`;
}
