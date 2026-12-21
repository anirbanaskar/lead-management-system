import type { Metadata } from "next";
import { BreakdownTabs } from "@/components/dashboard/breakdown-tabs";
import { CallStatusBreakdown } from "@/components/dashboard/call-status";
import { DataTable } from "@/components/dashboard/data-table";
import { DashboardFilterBar } from "@/components/dashboard/filter-bar";
import { Funnel } from "@/components/dashboard/funnel";
import { KpiGrid } from "@/components/dashboard/kpi-grid";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { CsvLink, Widget } from "@/components/dashboard/widget";
import { requireUser } from "@/lib/auth/guards";
import { isAdminRole } from "@/lib/auth/roles";
import { formatRange } from "@/lib/domain/date-range";
import { getLookups } from "@/lib/db/queries/taxonomy";
import { listActiveCallers } from "@/lib/db/queries/user-admin";
import { requestTime } from "@/lib/request-time";
import { loadDashboard } from "@/lib/services/dashboard";
import { dashboardQueryString, parseDashboardFilters } from "@/lib/validation/dashboard";

export const metadata: Metadata = { title: "Dashboard" };

const GROUP_WORD = { day: "day", week: "week", month: "month" } as const;

export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const user = await requireUser();
  const admin = isAdminRole(user.role);
  const scopedCentres = user.role !== "super_admin" && user.centreIds.length > 0 ? user.centreIds : null;
  const filters = parseDashboardFilters(await searchParams, new Date(requestTime()));

  const [data, lookups, callers] = await Promise.all([
    loadDashboard(user, filters),
    getLookups(),
    admin ? listActiveCallers(scopedCentres) : Promise.resolve([]),
  ]);
  const centres = scopedCentres ? lookups.centres.filter((c) => scopedCentres.includes(c.id)) : lookups.centres;
  const csvQuery = admin ? dashboardQueryString(filters) : null;
  const per = GROUP_WORD[filters.group];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-muted-foreground text-sm">
          {data.isCaller
            ? "Your own leads and calls. Tap any number to see the leads behind it."
            : "Tap any number to see the leads behind it."}
        </p>
      </div>

      <DashboardFilterBar
        preset={filters.preset}
        range={filters.range}
        previous={data.previous}
        group={filters.group}
        showCaller={admin}
        utmOptions={data.utmOptions}
        options={{
          centres,
          classes: lookups.classes,
          programs: lookups.programs,
          sources: lookups.sources,
          statuses: lookups.statuses,
          stages: lookups.stages,
          callers,
        }}
      />

      <KpiGrid cards={data.kpis} previousLabel={formatRange(data.previous)} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Widget title="Trend" description={`New leads, calls and admissions per ${per}`} className="lg:col-span-2">
          <TrendChart points={data.trend} />
        </Widget>
        <Widget title="Pipeline funnel" description="Leads created in the period, by the furthest stage reached">
          <Funnel funnel={data.funnel} />
        </Widget>
      </div>

      <Widget
        title="Stage movement"
        description={`Leads that entered each stage, per ${per}`}
        action={csvQuery !== null ? <CsvLink widget="stages" query={csvQuery} /> : undefined}
      >
        <DataTable table={data.stageTable} caption="Leads entering each stage per period" />
      </Widget>

      {data.counsellors && (
        <Widget
          title="Caller performance"
          description="Sort by any column. Overdue is as of now."
          action={csvQuery !== null ? <CsvLink widget="counsellors" query={csvQuery} /> : undefined}
        >
          <DataTable
            table={data.counsellors}
            initialSort={{ key: "calls", dir: "desc" }}
            empty="No Callers in this view."
            caption="Caller performance"
          />
        </Widget>
      )}

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <Widget
          title="Follow-up health"
          description={`Right now: overdue follow-ups and open leads never called after ${data.neverCalledHours} hours`}
          action={csvQuery !== null ? <CsvLink widget="follow-ups" query={csvQuery} /> : undefined}
        >
          <DataTable
            table={data.followUps}
            empty="Nothing overdue and no stale uncalled leads. 🎉"
            caption="Follow-up health"
          />
        </Widget>
        <Widget
          title="Call outcomes"
          description="Calls in the period by status"
          action={csvQuery !== null ? <CsvLink widget="call-statuses" query={csvQuery} /> : undefined}
        >
          <CallStatusBreakdown view={data.callStatus} />
        </Widget>
      </div>

      <Widget title="Performance by source, campaign, program, class and centre">
        <BreakdownTabs tables={data.dimensions} csvQuery={csvQuery} />
      </Widget>

      <details className="text-muted-foreground rounded-lg border p-4 text-sm">
        <summary className="text-foreground cursor-pointer font-medium">About these numbers</summary>
        <ul className="mt-3 list-disc space-y-1.5 pl-5">
          <li>Dates are Indian Standard Time; weeks start on Monday.</li>
          <li>
            Each % change compares with the previous equivalent period ({formatRange(data.previous)}). “This month”
            compares with the same days of last month.
          </li>
          <li>
            <strong>Counselling, campus visits, applications, admissions</strong> count leads that entered that stage in
            the period. An admission is reaching “Fee Paid” or “Admitted”.
          </li>
          <li>
            <strong>Conversion</strong> is admissions ÷ new leads in the same period (for a Caller: ÷ the new leads they
            own).
          </li>
          <li>
            <strong>Funnel</strong> follows the leads created in the period and shows the furthest stage each has
            reached so far, so recent periods fill in over time.
          </li>
          <li>
            The <strong>Caller</strong> and <strong>Status</strong> filters match the lead’s owner and last status for
            lead counts, and the person who called and the call’s status for call counts.
          </li>
          <li>
            A follow-up is <strong>on time</strong> when the call answering it is logged within the grace period set in
            Settings.
          </li>
          <li>
            Call numbers count calls, so tapping one opens the <strong>leads</strong> behind them: 40 calls to 25 leads
            open a list of 25.
          </li>
          <li>
            <strong>UTM</strong> filters match the UTM values captured when the lead first came in (from the website
            form, an import, or the landing page URL). “Not set” finds leads without one.
          </li>
          <li>Test leads from Meta and Google are never counted.</li>
        </ul>
      </details>
    </div>
  );
}
