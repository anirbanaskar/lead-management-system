"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";

export function SyncTemplatesButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      size="lg"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await apiFetch<{ added: number; updated: number }>("/api/whatsapp/templates/sync", { json: {} });
          toast.success(`Synced: ${r.updated} updated, ${r.added} new from WhatsApp Manager`);
          router.refresh();
        } catch (err) {
          toast.error(err instanceof ApiError ? err.message : "Sync failed.");
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />} Sync from Meta
    </Button>
  );
}
