"use client";

import { ExportMenu } from "@/components/exports/export-menu";
import type { ReportShow } from "@/lib/domain/wa-reports";

/** "Export" for a campaign's recipients: the rows matching the current filter and search. */
export function ReportExport({
  campaignId,
  show,
  q,
  total,
}: {
  campaignId: string;
  show: ReportShow;
  q?: string;
  total: number;
}) {
  return (
    <ExportMenu
      size="sm"
      href={(format) => {
        const p = new URLSearchParams({ format, show });
        if (q) p.set("q", q);
        return `/api/whatsapp/campaigns/${campaignId}/export?${p.toString()}`;
      }}
      hint={`${total.toLocaleString("en-IN")} recipient${total === 1 ? "" : "s"} matching`}
    />
  );
}
