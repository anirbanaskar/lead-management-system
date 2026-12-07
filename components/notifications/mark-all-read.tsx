"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";

export function MarkAllRead() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await apiFetch("/api/notifications/read", { json: {} });
          router.refresh();
        } catch (err) {
          toast.error(err instanceof ApiError ? err.message : "Could not update.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <CheckCheck aria-hidden /> Mark all as read
    </Button>
  );
}
