/** Display formatting for dashboard numbers (client-safe). */

export type DisplayFormat = "int" | "pct" | "duration" | "num" | "text";

const intFmt = new Intl.NumberFormat("en-IN");

/** 45 s · 12 min · 3.5 h · 2.1 days */
export function fmtDuration(secs: number): string {
  if (secs < 60) return `${Math.round(secs)} s`;
  if (secs < 3600) return `${Math.round(secs / 60)} min`;
  if (secs < 86_400) return `${(secs / 3600).toFixed(1)} h`;
  return `${(secs / 86_400).toFixed(1)} days`;
}

export function fmtValue(v: string | number | null | undefined, format: DisplayFormat): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v;
  switch (format) {
    case "pct":
      return `${v.toFixed(v >= 99.95 || v === 0 ? 0 : 1)}%`;
    case "num":
      return v.toFixed(1);
    case "duration":
      return fmtDuration(v);
    default:
      return intFmt.format(v);
  }
}

/** "+12%" / "−3.4 pts" style change text. */
export function fmtChange(change: number, format: DisplayFormat): string {
  const sign = change > 0 ? "+" : change < 0 ? "−" : "±";
  const abs = Math.abs(change);
  if (format === "pct") return `${sign}${abs.toFixed(1)} pts`;
  return `${sign}${abs >= 10 ? Math.round(abs) : abs.toFixed(1)}%`;
}
