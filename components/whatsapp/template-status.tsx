import { Badge } from "@/components/ui/badge";
import type { TemplateStatus } from "@/lib/db/queries/wa-campaigns";
import { cn } from "@/lib/utils";

const STYLE: Record<TemplateStatus, { label: string; className: string }> = {
  draft: { label: "Draft", className: "bg-muted text-muted-foreground" },
  pending: { label: "In review", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  approved: {
    label: "Approved",
    className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  },
  rejected: { label: "Rejected", className: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
  paused: {
    label: "Paused by Meta",
    className: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300",
  },
  disabled: { label: "Disabled", className: "bg-muted text-muted-foreground line-through" },
};

export function TemplateStatusBadge({ status }: { status: TemplateStatus }) {
  const s = STYLE[status];
  return <Badge className={cn("border-transparent", s.className)}>{s.label}</Badge>;
}
