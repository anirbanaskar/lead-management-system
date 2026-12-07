import type { Metadata } from "next";
import Link from "next/link";
import { ImportStatusBadge } from "@/components/imports/import-status";
import { ImportUpload } from "@/components/imports/import-upload";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireRole } from "@/lib/auth/guards";
import { listImportJobs } from "@/lib/db/queries/imports";
import { fmtDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Import leads" };

export default async function ImportsPage() {
  const user = await requireRole("super_admin", "admin");
  const jobs = await listImportJobs(user.role === "super_admin" ? null : user.id);
  const n = (v: number) => v.toLocaleString("en-IN");

  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Import leads</h1>
        <p className="text-muted-foreground text-sm">
          Bring in leads from fairs, schools and old spreadsheets. Phone numbers already in the system are never
          duplicated.
        </p>
      </div>

      <ImportUpload />

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Past imports</h2>
        {jobs.length === 0 ? (
          <p className="text-muted-foreground rounded-lg border p-6 text-sm">No imports yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>File</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Rows</TableHead>
                  <TableHead className="text-right">Added</TableHead>
                  <TableHead className="text-right">Updated</TableHead>
                  <TableHead className="text-right">Skipped</TableHead>
                  <TableHead className="text-right">Failed</TableHead>
                  <TableHead>When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.map((j) => (
                  <TableRow key={j.id}>
                    <TableCell className="max-w-64">
                      <Link
                        href={`/imports/${j.id}`}
                        className="text-primary block truncate font-medium hover:underline"
                      >
                        {j.fileName}
                      </Link>
                      <span className="text-muted-foreground text-xs">
                        {j.sheetName ? `${j.sheetName} · ` : ""}
                        {j.createdByName}
                      </span>
                    </TableCell>
                    <TableCell>
                      <ImportStatusBadge status={j.status} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{n(j.totalRows)}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(j.insertedCount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(j.updatedCount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(j.skippedCount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(j.failedCount)}</TableCell>
                    <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                      {fmtDateTime(j.createdAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}
