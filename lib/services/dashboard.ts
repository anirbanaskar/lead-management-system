import "server-only";
import type { SessionUser } from "@/lib/auth/session";
import { scopeFor, type Scope } from "@/lib/auth/roles";
import { leadsHref, type Drill, type LinkFilters } from "@/lib/domain/dashboard-links";
import { bucketsFor, pctChange, previousRange, type Bucket, type DateRange } from "@/lib/domain/date-range";
import {
  DIMENSIONS,
  getCallStatusBreakdown,
  getCounsellorPerformance,
  getDimensionPerformance,
  getFollowUpHealth,
  getFunnel,
  getKpis,
  getRefNames,
  getStageEntries,
  getTrend,
  getUtmOptions,
  type Dimension,
  type KpiValues,
  type RefNames,
  type UtmOptions,
} from "@/lib/db/queries/dashboard";
import { getSetting } from "@/lib/db/queries/settings";
import { getLookups, type StageOption } from "@/lib/db/queries/taxonomy";
import type { DashboardFilters } from "@/lib/validation/dashboard";

// ---------------------------------------------------------------------------
// View models (plain JSON, safe to pass to Client Components)
// ---------------------------------------------------------------------------

export type ValueFormat = "int" | "pct" | "duration" | "num";

export interface KpiCard {
  key: string;
  label: string;
  value: number | null;
  format: ValueFormat;
  previous: number | null;
  /** % change, or percentage points for "pct" values. */
  change: number | null;
  goodWhenUp: boolean;
  hint?: string;
  href?: string;
}

export interface Column {
  key: string;
  label: string;
  format: ValueFormat | "text";
  hint?: string;
}
export interface Cell {
  v: string | number | null;
  href?: string;
  tone?: "warn" | "bad";
}
export interface TableModel {
  columns: Column[];
  rows: { id: string; cells: Record<string, Cell> }[];
}

export interface TrendPoint {
  key: string;
  label: string;
  leads: number;
  calls: number;
  connected: number;
  admissions: number;
  href: string;
}

export interface FunnelStep {
  id: string;
  name: string;
  color: string;
  n: number;
  pctOfPrev: number | null;
  pctOfTotal: number | null;
  href: string;
}

export interface CallStatusView {
  total: number;
  categories: { category: string; label: string; n: number; pct: number }[];
  statuses: { id: string; name: string; color: string; category: string; n: number; pct: number; href: string }[];
  perCaller: TableModel | null;
}

export interface DashboardData {
  filters: DashboardFilters;
  previous: DateRange;
  isCaller: boolean;
  kpis: KpiCard[];
  trend: TrendPoint[];
  funnel: { steps: FunnelStep[]; total: number; lost: number; totalHref: string; lostHref: string | null };
  stageTable: TableModel;
  counsellors: TableModel | null;
  dimensions: Record<Dimension, TableModel>;
  callStatus: CallStatusView;
  followUps: TableModel;
  neverCalledHours: number;
  /** Captured UTM values within the viewer's scope, for the filter dropdowns. */
  utmOptions: UtmOptions;
}

// ---------------------------------------------------------------------------

export const CATEGORY_LABEL: Record<string, string> = {
  positive: "Positive",
  neutral: "Neutral",
  not_connected: "Not connected",
  negative: "Negative",
  invalid: "Invalid / junk",
};
export const CATEGORY_ORDER = ["positive", "neutral", "not_connected", "negative", "invalid"];

const pct = (a: number, b: number): number | null => (b > 0 ? (a / b) * 100 : null);
const ids = (stages: StageOption[], pred: (s: StageOption) => boolean) => stages.filter(pred).map((s) => s.id);

const linkFilters = (f: DashboardFilters): LinkFilters => ({
  range: f.range,
  centre: f.centre,
  class: f.class,
  program: f.program,
  source: f.source,
  status: f.status,
  stage: f.stage,
  caller: f.caller,
  utm: f.utm,
});

interface Ctx {
  user: SessionUser;
  scope: Scope;
  f: DashboardFilters;
  lf: LinkFilters;
  stages: StageOption[];
  admissionStages: string[];
  href: (d: Drill, extra?: Record<string, string | string[] | null | undefined>) => string;
}

async function context(user: SessionUser, f: DashboardFilters): Promise<Ctx & { names: RefNames }> {
  const [lookups, names] = await Promise.all([getLookups(), getRefNames()]);
  const lf = linkFilters(f);
  return {
    user,
    scope: scopeFor(user),
    f,
    lf,
    stages: lookups.stages,
    admissionStages: ids(lookups.stages, (s) => s.kind === "won" || s.code === "fee_paid"),
    href: (d, extra) => leadsHref(lf, d, extra),
    names,
  };
}

// ---------------------------------------------------------------------------
// Widgets
// ---------------------------------------------------------------------------

function kpiCards(ctx: Ctx, cur: KpiValues, prev: KpiValues): KpiCard[] {
  const stageIds = (code: string) => ids(ctx.stages, (s) => s.code === code);
  const card = (
    key: string,
    label: string,
    value: (k: KpiValues) => number | null,
    opts: { format?: ValueFormat; goodWhenUp?: boolean; hint?: string; href?: string } = {},
  ): KpiCard => {
    const v = value(cur);
    const p = value(prev);
    const format = opts.format ?? "int";
    const change = v === null || p === null ? null : format === "pct" ? v - p : pctChange(v, p);
    return {
      key,
      label,
      value: v,
      previous: p,
      change,
      format,
      goodWhenUp: opts.goodWhenUp ?? true,
      hint: opts.hint,
      href: opts.href,
    };
  };
  const enteredHref = (stages: string[]) => (stages.length ? ctx.href({ kind: "entered", stages }) : undefined);
  const connectRate = pct(cur.connected, cur.calls);
  const conversion = (k: KpiValues) => pct(k.admissions, k.newLeads);
  return [
    card("newLeads", "New leads", (k) => k.newLeads, { href: ctx.href({ kind: "created" }) }),
    card("calls", "Calls made", (k) => k.calls, {
      href: ctx.href({ kind: "called" }),
      hint: cur.leadsCalled ? `${cur.leadsCalled.toLocaleString("en-IN")} leads called` : undefined,
    }),
    card("connected", "Connected calls", (k) => k.connected, {
      href: ctx.href({ kind: "connected" }),
      hint: connectRate === null ? undefined : `${connectRate.toFixed(1)}% connect rate`,
    }),
    card("contacted", "Leads contacted", (k) => k.contacted, {
      href: ctx.href({ kind: "connected" }),
      hint: "Unique leads with a connected call",
    }),
    card("counselling", "Counselling done", (k) => k.counselling, { href: enteredHref(stageIds("counselling_done")) }),
    card("campusVisits", "Campus visits", (k) => k.campusVisits, { href: enteredHref(stageIds("campus_visit_done")) }),
    card("applications", "Applications", (k) => k.applications, {
      href: enteredHref(stageIds("application_submitted")),
    }),
    card("admissions", "Fees paid / Admissions", (k) => k.admissions, { href: enteredHref(ctx.admissionStages) }),
    card("conversion", "Lead → admission", conversion, {
      format: "pct",
      hint: "Admissions ÷ new leads in the period",
    }),
    card("firstCall", "Avg. time to first call", (k) => k.firstCallSecs, {
      format: "duration",
      goodWhenUp: false,
      hint: cur.firstCallLeads
        ? `Over ${cur.firstCallLeads.toLocaleString("en-IN")} leads created in the period`
        : undefined,
      href: ctx.href({ kind: "created" }),
    }),
  ];
}

function trendPoints(ctx: Ctx, buckets: Bucket[], data: Awaited<ReturnType<typeof getTrend>>): TrendPoint[] {
  return buckets.map((b) => {
    const t = data.get(b.key);
    return {
      key: b.key,
      label: b.label,
      leads: t?.leads ?? 0,
      calls: t?.calls ?? 0,
      connected: t?.connected ?? 0,
      admissions: t?.admissions ?? 0,
      href: ctx.href({ kind: "created", range: { from: b.from, to: b.to } }),
    };
  });
}

function funnelView(ctx: Ctx, data: Awaited<ReturnType<typeof getFunnel>>): DashboardData["funnel"] {
  const open = ctx.stages.filter((s) => s.kind !== "lost");
  let prevN: number | null = null;
  const steps = open.map((s) => {
    const n = data.reached.get(s.id) ?? 0;
    const step: FunnelStep = {
      id: s.id,
      name: s.name,
      color: s.color,
      n,
      pctOfPrev: prevN === null ? null : pct(n, prevN),
      pctOfTotal: pct(n, data.total),
      href: ctx.href({
        kind: "entered",
        cohort: true,
        stages: open.filter((x) => x.sortOrder >= s.sortOrder).map((x) => x.id),
      }),
    };
    prevN = n;
    return step;
  });
  const lostIds = ids(ctx.stages, (s) => s.kind === "lost");
  return {
    steps,
    total: data.total,
    lost: data.lost,
    totalHref: ctx.href({ kind: "created" }),
    lostHref: lostIds.length ? ctx.href({ kind: "created" }, { stage: lostIds }) : null,
  };
}

function stageTableView(ctx: Ctx, buckets: Bucket[], data: Awaited<ReturnType<typeof getStageEntries>>): TableModel {
  const columns: Column[] = [
    {
      key: "period",
      label: ctx.f.group === "day" ? "Day" : ctx.f.group === "week" ? "Week of" : "Month",
      format: "text",
    },
    ...ctx.stages.map((s) => ({ key: s.id, label: s.name, format: "int" as const })),
  ];
  const rows: TableModel["rows"] = buckets.map((b) => {
    const m = data.get(b.key);
    const cells: Record<string, Cell> = { period: { v: b.label } };
    for (const s of ctx.stages) {
      const n = m?.get(s.id) ?? 0;
      cells[s.id] = {
        v: n,
        href: n ? ctx.href({ kind: "entered", stages: [s.id], range: { from: b.from, to: b.to } }) : undefined,
      };
    }
    return { id: b.key, cells };
  });
  const total: Record<string, Cell> = { period: { v: "Total" } };
  for (const s of ctx.stages) {
    const n = rows.reduce((sum, r) => sum + Number(r.cells[s.id].v), 0);
    total[s.id] = { v: n, href: n ? ctx.href({ kind: "entered", stages: [s.id] }) : undefined };
  }
  rows.push({ id: "_total", cells: total });
  return { columns, rows };
}

async function counsellorTable(ctx: Ctx, grace: number): Promise<TableModel> {
  const rows = await getCounsellorPerformance(ctx.scope, ctx.f, ctx.f.range, grace);
  return {
    columns: [
      { key: "name", label: "Caller", format: "text" },
      {
        key: "assigned",
        label: "Leads assigned",
        format: "int",
        hint: "New leads in the period now owned by the Caller",
      },
      { key: "calls", label: "Calls", format: "int" },
      { key: "connected", label: "Connected", format: "int" },
      { key: "connectRate", label: "Connect rate", format: "pct" },
      { key: "perLead", label: "Calls / lead", format: "num" },
      {
        key: "due",
        label: "Follow-ups due",
        format: "int",
        hint: "Follow-ups that fell due in the period (up to now)",
      },
      { key: "onTime", label: "Done on time", format: "int" },
      { key: "onTimePct", label: "On time %", format: "pct" },
      { key: "overdue", label: "Overdue now", format: "int" },
      { key: "admissions", label: "Admissions", format: "int" },
      { key: "conversion", label: "Conversion", format: "pct", hint: "Admissions ÷ leads assigned" },
    ],
    rows: rows.map((r) => {
      const owner = { owner: r.userId };
      const onTimePct = pct(r.followUpsOnTime, r.followUpsDue);
      return {
        id: r.userId,
        cells: {
          name: { v: r.isActive ? r.name : `${r.name} (inactive)` },
          assigned: { v: r.assigned, href: ctx.href({ kind: "created" }, owner) },
          calls: { v: r.calls, href: ctx.href({ kind: "called", by: [r.userId] }) },
          connected: { v: r.connected, href: ctx.href({ kind: "connected", by: [r.userId] }) },
          connectRate: { v: pct(r.connected, r.calls) },
          perLead: { v: r.leadsCalled ? r.calls / r.leadsCalled : null },
          due: { v: r.followUpsDue },
          onTime: { v: r.followUpsOnTime },
          onTimePct: { v: onTimePct, tone: onTimePct !== null && onTimePct < 60 ? "warn" : undefined },
          overdue: {
            v: r.overdueNow,
            href: r.overdueNow ? ctx.href({ kind: "now" }, { ...owner, followUp: "overdue" }) : undefined,
            tone: r.overdueNow > 0 ? "bad" : undefined,
          },
          admissions: {
            v: r.admissions,
            href: r.admissions ? ctx.href({ kind: "entered", stages: ctx.admissionStages }, owner) : undefined,
          },
          conversion: { v: pct(r.admissions, r.assigned) },
        },
      };
    }),
  };
}

const DIM_LABEL: Record<Dimension, string> = {
  source: "Source",
  program: "Program",
  class: "Class",
  centre: "Centre",
  campaign: "Campaign / form",
};

async function dimensionTable(ctx: Ctx & { names: RefNames }, dim: Dimension): Promise<TableModel> {
  const rows = await getDimensionPerformance(ctx.scope, ctx.f, ctx.f.range, dim);
  const columns: Column[] = [
    { key: "name", label: DIM_LABEL[dim], format: "text" },
    ...(dim === "campaign" ? [{ key: "source", label: "Source", format: "text" as const }] : []),
    { key: "leads", label: "New leads", format: "int" },
    { key: "calls", label: "Calls", format: "int" },
    { key: "connectRate", label: "Connect rate", format: "pct" },
    { key: "admissions", label: "Admissions", format: "int" },
    { key: "conversion", label: "Conversion", format: "pct" },
  ];
  return {
    columns,
    rows: rows.map((r) => {
      let name: string;
      let source: string | undefined;
      let extra: Record<string, string> | null = null;
      if (dim === "campaign") {
        const [sid, ...rest] = (r.key ?? "|").split("|");
        const label = rest.join("|");
        name = label || "No campaign";
        source = ctx.names.source.get(sid) ?? "—";
        extra = { source: sid, campaign: label || "-" };
      } else if (r.key) {
        name = ctx.names[dim].get(r.key) ?? "Unknown";
        extra = { [dim]: r.key };
      } else {
        name = "Not set";
      }
      // Rows for "not set" can't be filtered in the lead list, so they have no links.
      const link = (d: Drill) => (extra ? ctx.href(d, extra) : undefined);
      return {
        id: r.key ?? "_none",
        cells: {
          name: { v: name },
          ...(dim === "campaign" ? { source: { v: source ?? "—" } } : {}),
          leads: { v: r.leads, href: r.leads ? link({ kind: "created" }) : undefined },
          calls: { v: r.calls, href: r.calls ? link({ kind: "called" }) : undefined },
          connectRate: { v: pct(r.connected, r.calls) },
          admissions: {
            v: r.admissions,
            href: r.admissions ? link({ kind: "entered", stages: ctx.admissionStages }) : undefined,
          },
          conversion: { v: pct(r.admissions, r.leads) },
        },
      };
    }),
  };
}

async function callStatusView(ctx: Ctx): Promise<CallStatusView> {
  const { rows, statuses } = await getCallStatusBreakdown(ctx.scope, ctx.f, ctx.f.range);
  const total = rows.reduce((s, r) => s + r.n, 0);
  const byStatus = new Map<string, number>();
  for (const r of rows) byStatus.set(r.statusId, (byStatus.get(r.statusId) ?? 0) + r.n);
  const meta = new Map(statuses.map((s) => [s.id, s]));

  const statusList = statuses
    .filter((s) => byStatus.has(s.id))
    .map((s) => {
      const n = byStatus.get(s.id) ?? 0;
      return {
        id: s.id,
        name: s.name,
        color: s.color,
        category: s.category,
        n,
        pct: pct(n, total) ?? 0,
        href: ctx.href({ kind: "called", status: [s.id] }),
      };
    })
    .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || b.n - a.n);

  const catTotals = new Map<string, number>();
  for (const s of statusList) catTotals.set(s.category, (catTotals.get(s.category) ?? 0) + s.n);
  const categories = CATEGORY_ORDER.filter((c) => catTotals.has(c)).map((c) => ({
    category: c,
    label: CATEGORY_LABEL[c] ?? c,
    n: catTotals.get(c) ?? 0,
    pct: pct(catTotals.get(c) ?? 0, total) ?? 0,
  }));

  let perCaller: TableModel | null = null;
  if (ctx.user.role !== "caller") {
    const users = new Map<string, { name: string; total: number; cat: Map<string, number> }>();
    for (const r of rows) {
      const u = users.get(r.userId) ?? { name: r.userName, total: 0, cat: new Map() };
      const cat = meta.get(r.statusId)?.category ?? "neutral";
      u.total += r.n;
      u.cat.set(cat, (u.cat.get(cat) ?? 0) + r.n);
      users.set(r.userId, u);
    }
    const statusIdsOf = (cat: string) => statuses.filter((s) => s.category === cat).map((s) => s.id);
    perCaller = {
      columns: [
        { key: "name", label: "Caller", format: "text" },
        { key: "total", label: "Calls", format: "int" },
        ...categories.map((c) => ({ key: c.category, label: `${c.label} %`, format: "pct" as const })),
      ],
      rows: [...users.entries()]
        .sort((a, b) => b[1].total - a[1].total)
        .map(([id, u]) => ({
          id,
          cells: {
            name: { v: u.name },
            total: { v: u.total, href: ctx.href({ kind: "called", by: [id] }) },
            ...Object.fromEntries(
              categories.map((c) => {
                const n = u.cat.get(c.category) ?? 0;
                const share = pct(n, u.total);
                // Flag Callers whose junk / negative share is well above the team's.
                const flagged =
                  (c.category === "invalid" || c.category === "negative" || c.category === "not_connected") &&
                  share !== null &&
                  u.total >= 10 &&
                  share >= Math.max(c.pct * 1.5, c.pct + 10);
                return [
                  c.category,
                  {
                    v: share,
                    href: n ? ctx.href({ kind: "called", by: [id], status: statusIdsOf(c.category) }) : undefined,
                    tone: flagged ? ("bad" as const) : undefined,
                  },
                ];
              }),
            ),
          },
        })),
    };
  }
  return { total, categories, statuses: statusList, perCaller };
}

async function followUpTable(ctx: Ctx, hours: number): Promise<TableModel> {
  const rows = await getFollowUpHealth(ctx.scope, ctx.f, hours);
  return {
    columns: [
      { key: "name", label: "Caller", format: "text" },
      { key: "overdue", label: "Overdue follow-ups", format: "int" },
      { key: "neverCalled", label: `Never called (> ${hours} h)`, format: "int" },
    ],
    rows: rows.map((r) => {
      const owner = { owner: r.userId ?? "unassigned" };
      return {
        id: r.userId ?? "_unassigned",
        cells: {
          name: { v: r.name ?? "Unassigned" },
          overdue: {
            v: r.overdue,
            href: r.overdue ? ctx.href({ kind: "now" }, { ...owner, followUp: "overdue" }) : undefined,
            tone: r.overdue ? "bad" : undefined,
          },
          neverCalled: {
            v: r.neverCalled,
            href: r.neverCalled
              ? ctx.href({ kind: "now" }, { ...owner, neverCalled: "1", state: "open", minAge: String(hours) })
              : undefined,
            tone: r.neverCalled ? "warn" : undefined,
          },
        },
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

/** Everything the dashboard page shows. Queries run in parallel. */
export async function loadDashboard(user: SessionUser, f: DashboardFilters): Promise<DashboardData> {
  const ctx = await context(user, f);
  const isCaller = user.role === "caller";
  const previous = previousRange(f.range);
  const buckets = bucketsFor(f.range, f.group);
  const [grace, neverCalledHours] = await Promise.all([
    getSetting("follow_up_on_time_grace_minutes"),
    getSetting("never_called_alert_hours"),
  ]);

  const [cur, prev, trend, funnel, entries, counsellors, dims, callStatus, followUps, utmOptions] = await Promise.all([
    getKpis(ctx.scope, f, f.range),
    getKpis(ctx.scope, f, previous),
    getTrend(ctx.scope, f, f.range, f.group),
    getFunnel(ctx.scope, f, f.range),
    getStageEntries(ctx.scope, f, f.range, f.group),
    isCaller ? Promise.resolve(null) : counsellorTable(ctx, grace),
    Promise.all(DIMENSIONS.map((d) => dimensionTable(ctx, d))),
    callStatusView(ctx),
    followUpTable(ctx, neverCalledHours),
    getUtmOptions(ctx.scope),
  ]);

  return {
    filters: f,
    previous,
    isCaller,
    kpis: kpiCards(ctx, cur, prev),
    trend: trendPoints(ctx, buckets, trend),
    funnel: funnelView(ctx, funnel),
    stageTable: stageTableView(ctx, buckets, entries),
    counsellors,
    dimensions: Object.fromEntries(DIMENSIONS.map((d, i) => [d, dims[i]])) as Record<Dimension, TableModel>,
    callStatus,
    followUps,
    neverCalledHours,
    utmOptions,
  };
}

export const EXPORT_WIDGETS = ["stages", "counsellors", "call-statuses", "follow-ups", ...DIMENSIONS] as const;
export type ExportWidget = (typeof EXPORT_WIDGETS)[number];

/** One widget as a table, for CSV export. Null when the user can't see that widget. */
export async function loadWidgetTable(
  user: SessionUser,
  f: DashboardFilters,
  widget: ExportWidget,
): Promise<TableModel | null> {
  const ctx = await context(user, f);
  switch (widget) {
    case "stages":
      return stageTableView(ctx, bucketsFor(f.range, f.group), await getStageEntries(ctx.scope, f, f.range, f.group));
    case "counsellors":
      return user.role === "caller" ? null : counsellorTable(ctx, await getSetting("follow_up_on_time_grace_minutes"));
    case "call-statuses": {
      const v = await callStatusView(ctx);
      return (
        v.perCaller ?? {
          columns: [
            { key: "name", label: "Status", format: "text" },
            { key: "n", label: "Calls", format: "int" },
            { key: "pct", label: "Share", format: "pct" },
          ],
          rows: v.statuses.map((s) => ({ id: s.id, cells: { name: { v: s.name }, n: { v: s.n }, pct: { v: s.pct } } })),
        }
      );
    }
    case "follow-ups":
      return followUpTable(ctx, await getSetting("never_called_alert_hours"));
    default:
      return dimensionTable(ctx, widget);
  }
}

/** Plain-text value for CSV / display. */
export function formatValue(v: Cell["v"], format: Column["format"]): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  switch (format) {
    case "pct":
      return v.toFixed(1);
    case "num":
      return v.toFixed(2);
    default:
      return String(v);
  }
}
