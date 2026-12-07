"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, RefreshCw, RotateCcw, Sheet } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { ApiError, apiFetch } from "@/lib/client/api-fetch";

/** Re-render the (server) status page every few seconds while something is happening. */
export function SyncAutoRefresh({ busy }: { busy: boolean }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), busy ? 4000 : 30_000);
    return () => clearInterval(t);
  }, [busy, router]);
  return null;
}

export function SyncActions({
  configured,
  failedCount,
  canResync,
  resyncActive,
  spreadsheetUrl,
}: {
  configured: boolean;
  failedCount: number;
  canResync: boolean;
  resyncActive: boolean;
  spreadsheetUrl: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<null | "run" | "retry" | "resync">(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const call = async (kind: "run" | "retry" | "resync") => {
    setBusy(kind);
    try {
      if (kind === "run") {
        const r = await apiFetch<{ message: string }>("/api/sync/run", { method: "POST" });
        toast.success(r.message);
      } else if (kind === "retry") {
        const r = await apiFetch<{ count: number }>("/api/sync/retry-failed", { method: "POST" });
        toast.success(
          r.count
            ? `Retrying ${r.count.toLocaleString("en-IN")} failed change${r.count === 1 ? "" : "s"}.`
            : "Nothing to retry.",
        );
      } else {
        await apiFetch("/api/sync/full-resync", { method: "POST" });
        toast.success("Full resync started. It runs in the background; you can leave this page.");
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setBusy(null);
      router.refresh();
    }
  };

  return (
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => void call("run")} disabled={!configured || busy !== null}>
        <RefreshCw className={busy === "run" ? "animate-spin" : undefined} aria-hidden />
        {busy === "run" ? "Syncing…" : "Sync now"}
      </Button>
      <Button
        variant="outline"
        onClick={() => void call("retry")}
        disabled={!configured || failedCount === 0 || busy !== null}
      >
        <RotateCcw aria-hidden /> Retry failed{failedCount ? ` (${failedCount.toLocaleString("en-IN")})` : ""}
      </Button>
      {canResync && (
        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogTrigger
            render={<Button variant="outline" disabled={!configured || resyncActive || busy !== null} />}
          >
            <Sheet aria-hidden /> Full resync
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Rebuild the whole spreadsheet?</AlertDialogTitle>
              <AlertDialogDescription>
                Every row in the Leads, Calls, Stage_History and Users tabs is cleared and written again from the
                database. Anything typed into those tabs by hand is lost (other tabs are not touched). With many leads
                this takes a few minutes; the app keeps working meanwhile.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setConfirmOpen(false);
                  void call("resync");
                }}
              >
                Rebuild
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {spreadsheetUrl && (
        <Button variant="ghost" render={<a href={spreadsheetUrl} target="_blank" rel="noopener noreferrer" />}>
          <ExternalLink aria-hidden /> Open spreadsheet
        </Button>
      )}
    </div>
  );
}
