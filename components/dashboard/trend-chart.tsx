"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TrendPoint } from "@/lib/services/dashboard";
import { cn } from "@/lib/utils";

const SERIES = [
  { key: "leads", label: "New leads", color: "#3b82f6" },
  { key: "calls", label: "Calls", color: "#f59e0b" },
  { key: "connected", label: "Connected", color: "#a855f7" },
  { key: "admissions", label: "Admissions", color: "#16a34a" },
] as const;
type SeriesKey = (typeof SERIES)[number]["key"];

const axisTick = { fill: "var(--muted-foreground)", fontSize: 12 };

/**
 * New leads (bars), calls and admissions (lines) per day / week / month.
 * Calls use the right-hand axis because they run much higher than leads.
 * Clicking a period opens the leads created in it.
 */
export function TrendChart({ points }: { points: TrendPoint[] }) {
  const router = useRouter();
  const [hidden, setHidden] = useState<Set<SeriesKey>>(new Set(["connected"]));
  const toggle = (k: SeriesKey) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Series">
        {SERIES.map((s) => {
          const on = !hidden.has(s.key);
          return (
            <button
              key={s.key}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(s.key)}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors",
                on ? "bg-muted/60" : "text-muted-foreground opacity-60",
              )}
            >
              <span className="size-2.5 rounded-full" style={{ background: s.color }} aria-hidden />
              {s.label}
            </button>
          );
        })}
      </div>
      <div className="h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={points}
            margin={{ top: 8, right: 4, bottom: 0, left: -12 }}
            onClick={(state) => {
              const i = Number(state?.activeTooltipIndex);
              const p = Number.isInteger(i) ? points[i] : undefined;
              if (p) router.push(p.href);
            }}
            style={{ cursor: "pointer" }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
            <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={false} minTickGap={16} />
            <YAxis yAxisId="left" tick={axisTick} tickLine={false} axisLine={false} allowDecimals={false} width={44} />
            <YAxis
              yAxisId="right"
              orientation="right"
              tick={axisTick}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
              width={44}
              hide={hidden.has("calls") && hidden.has("connected")}
            />
            <Tooltip
              cursor={{ fill: "var(--muted)", opacity: 0.5 }}
              contentStyle={{
                background: "var(--popover)",
                border: "1px solid var(--border)",
                borderRadius: 8,
                color: "var(--popover-foreground)",
                fontSize: 12,
              }}
              labelStyle={{ fontWeight: 600, marginBottom: 4 }}
            />
            <Legend wrapperStyle={{ display: "none" }} />
            {!hidden.has("leads") && (
              <Bar
                yAxisId="left"
                dataKey="leads"
                name="New leads"
                fill="#3b82f6"
                radius={[3, 3, 0, 0]}
                maxBarSize={36}
              />
            )}
            {!hidden.has("admissions") && (
              <Line
                yAxisId="left"
                type="monotone"
                dataKey="admissions"
                name="Admissions"
                stroke="#16a34a"
                strokeWidth={2}
                dot={points.length <= 31}
              />
            )}
            {!hidden.has("calls") && (
              <Line
                yAxisId="right"
                type="monotone"
                dataKey="calls"
                name="Calls (right axis)"
                stroke="#f59e0b"
                strokeWidth={2}
                dot={points.length <= 31}
              />
            )}
            {!hidden.has("connected") && (
              <Line
                yAxisId="right"
                type="monotone"
                dataKey="connected"
                name="Connected (right axis)"
                stroke="#a855f7"
                strokeWidth={2}
                strokeDasharray="4 3"
                dot={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="text-muted-foreground text-xs">Tap a period to see the leads created in it.</p>
    </div>
  );
}
