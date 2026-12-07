import { Flame, Snowflake, Sun } from "lucide-react";
import { cn } from "@/lib/utils";

/** Colour-dot badge for stages and statuses (colours come from settings). */
export function ColorBadge({
  color,
  children,
  className,
}: {
  color: string | null;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        className,
      )}
      style={color ? { borderColor: `${color}55`, backgroundColor: `${color}14` } : undefined}
    >
      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color ?? "#94a3b8" }} aria-hidden />
      <span className="truncate">{children}</span>
    </span>
  );
}

const PRIORITY = {
  hot: { label: "Hot", icon: Flame, cls: "text-red-600 dark:text-red-400" },
  warm: { label: "Warm", icon: Sun, cls: "text-amber-600 dark:text-amber-400" },
  cold: { label: "Cold", icon: Snowflake, cls: "text-sky-600 dark:text-sky-400" },
} as const;

export function PriorityBadge({
  priority,
  showLabel = true,
}: {
  priority: "hot" | "warm" | "cold";
  showLabel?: boolean;
}) {
  const p = PRIORITY[priority];
  const Icon = p.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", p.cls)} title={`${p.label} lead`}>
      <Icon className="size-3.5" aria-hidden />
      {showLabel ? p.label : <span className="sr-only">{p.label}</span>}
    </span>
  );
}
