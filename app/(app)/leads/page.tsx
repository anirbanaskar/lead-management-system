import type { Metadata } from "next";
import { requestTime } from "@/lib/request-time";
import Link from "next/link";
import { Plus } from "lucide-react";
import { DrillBanner } from "@/components/leads/drill-banner";
import { LeadFilters } from "@/components/leads/lead-filters";
import { LeadsExport } from "@/components/leads/leads-export";
import { SaveLeadsSegment } from "@/components/whatsapp/save-leads-segment";
import { LeadsTable } from "@/components/leads/leads-table";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/guards";
import { isAdminRole, scopeFor } from "@/lib/auth/roles";
import { listLeads } from "@/lib/db/queries/leads";
import { getUserNames } from "@/lib/db/queries/names";
import { getLookups } from "@/lib/db/queries/taxonomy";
import { listActiveCallers } from "@/lib/db/queries/user-admin";
import { canUseWhatsApp } from "@/lib/services/whatsapp";
import { parseLeadFilters } from "@/lib/validation/leads";

export const metadata: Metadata = { title: "Leads" };

export default async function LeadsPage({ searchParams }: PageProps<"/leads">) {
  const user = await requireUser();
  const sp = await searchParams;
  const filters = parseLeadFilters(sp);
  const admin = isAdminRole(user.role);
  const scoped = user.role === "admin" && user.centreIds.length > 0;

  const [{ rows, total }, lookups, callers, userNames] = await Promise.all([
    listLeads(scopeFor(user), filters),
    getLookups(),
    admin ? listActiveCallers(scoped ? user.centreIds : null) : Promise.resolve([]),
    getUserNames(filters.evBy),
  ]);
  if (user.role !== "super_admin" && user.centreIds.length) {
    lookups.centres = lookups.centres.filter((c) => user.centreIds.includes(c.id));
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Leads</h1>
          <p className="text-muted-foreground text-sm">
            {user.role === "caller" ? "Leads assigned to you." : "All leads in your centres. Leads are never deleted."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canUseWhatsApp(user) && total > 0 && <SaveLeadsSegment total={total} />}
          {admin && total > 0 && <LeadsExport total={total} />}
          <Button render={<Link href="/leads/new" />} size="lg">
            <Plus aria-hidden /> New lead
          </Button>
        </div>
      </div>
      <DrillBanner filters={filters} lookups={lookups} userNames={userNames} searchParams={sp} />
      <LeadFilters lookups={lookups} callers={callers} showOwner={admin} />
      <LeadsTable
        rows={rows}
        total={total}
        page={filters.page}
        pageSize={filters.pageSize}
        sort={filters.sort}
        dir={filters.dir}
        canBulk={admin}
        callers={callers}
        stages={lookups.stages}
        now={requestTime()}
      />
    </div>
  );
}
