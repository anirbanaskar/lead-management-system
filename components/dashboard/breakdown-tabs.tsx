"use client";

import { DataTable } from "@/components/dashboard/data-table";
import { CsvLink } from "@/components/dashboard/widget";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Dimension } from "@/lib/db/queries/dashboard";
import type { TableModel } from "@/lib/services/dashboard";

const TABS: { key: Dimension; label: string; empty: string }[] = [
  { key: "source", label: "Source", empty: "No leads or calls in this period." },
  { key: "campaign", label: "Campaign / form", empty: "No leads or calls in this period." },
  { key: "program", label: "Program", empty: "No leads or calls in this period." },
  { key: "class", label: "Class", empty: "No leads or calls in this period." },
  { key: "centre", label: "Centre", empty: "No leads or calls in this period." },
];

/** Source, campaign, program, class and centre performance, one tab each. */
export function BreakdownTabs({
  tables,
  csvQuery,
}: {
  tables: Record<Dimension, TableModel>;
  /** Query string for CSV links, or null when exports aren't allowed. */
  csvQuery: string | null;
}) {
  return (
    <Tabs defaultValue="source" className="flex flex-col gap-3">
      <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <TabsList>
          {TABS.map((t) => (
            <TabsTrigger key={t.key} value={t.key}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {TABS.map((t) => (
        <TabsContent key={t.key} value={t.key} className="flex flex-col gap-2">
          <DataTable
            table={tables[t.key]}
            initialSort={{ key: "leads", dir: "desc" }}
            empty={t.empty}
            caption={`Performance by ${t.label.toLowerCase()}`}
          />
          {csvQuery !== null && (
            <div className="flex justify-end">
              <CsvLink widget={t.key} query={csvQuery} />
            </div>
          )}
        </TabsContent>
      ))}
    </Tabs>
  );
}
