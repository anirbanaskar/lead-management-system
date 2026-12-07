"use client";

import { useSearchParams } from "next/navigation";
import { ExportMenu, exportUrl } from "@/components/exports/export-menu";

/** Header "Export" on the lead list: everything matching the current filters, in the current sort. */
export function LeadsExport({ total }: { total: number }) {
  const params = useSearchParams();
  return (
    <ExportMenu
      href={(format) => exportUrl("/api/leads/export", params, format)}
      hint={`${total.toLocaleString("en-IN")} lead${total === 1 ? "" : "s"} matching the filters`}
    />
  );
}
