import { Badge } from "@/components/ui/badge";
import type { ImportStatus } from "@/lib/db/queries/imports";

const LABEL: Record<ImportStatus, string> = {
  uploaded: "Needs mapping",
  mapped: "Ready to import",
  running: "Importing",
  completed: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

export function ImportStatusBadge({ status }: { status: ImportStatus }) {
  const variant =
    status === "completed"
      ? "default"
      : status === "failed"
        ? "destructive"
        : status === "cancelled"
          ? "outline"
          : "secondary";
  return <Badge variant={variant}>{LABEL[status]}</Badge>;
}
