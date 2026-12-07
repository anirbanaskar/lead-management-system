import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ImportWizard } from "@/components/imports/import-wizard";
import { requireRole } from "@/lib/auth/guards";
import { allImportRows } from "@/lib/db/queries/imports";
import { getLookups } from "@/lib/db/queries/taxonomy";
import { listActiveCallers } from "@/lib/db/queries/user-admin";
import { HttpError } from "@/lib/errors";
import { loadJob } from "@/lib/services/imports";

export const metadata: Metadata = { title: "Import" };

export default async function ImportJobPage({ params }: PageProps<"/imports/[id]">) {
  const user = await requireRole("super_admin", "admin");
  const { id } = await params;
  const job = await loadJob(user, id).catch((err) => {
    if (err instanceof HttpError && err.status === 404) notFound();
    throw err;
  });

  const scoped = user.role === "admin" && user.centreIds.length > 0;
  const [lookups, callers, rows] = await Promise.all([
    getLookups(),
    listActiveCallers(scoped ? user.centreIds : null),
    job.status === "uploaded" || job.status === "mapped" ? allImportRows(id) : Promise.resolve([]),
  ]);

  // Up to three example values per column for the mapping table.
  const samples: Record<string, string[]> = {};
  for (const h of job.headers) {
    const seen = new Set<string>();
    for (const r of rows) {
      const v = r.raw[h];
      if (v && !seen.has(v)) seen.add(v);
      if (seen.size >= 3) break;
    }
    samples[h] = [...seen].map((v) => (v.length > 40 ? `${v.slice(0, 40)}…` : v));
  }

  return (
    <div className="max-w-5xl">
      <ImportWizard
        job={job}
        samples={samples}
        options={{
          centres: scoped ? lookups.centres.filter((c) => user.centreIds.includes(c.id)) : lookups.centres,
          classes: lookups.classes,
          programs: lookups.programs,
          sources: lookups.sources,
          callers: callers.map((c) => ({ id: c.id, name: c.name })),
        }}
      />
    </div>
  );
}
