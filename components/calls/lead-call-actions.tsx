"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ClipboardPen, MessageCircle, Phone, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { useCallLogger, type CallTarget } from "@/components/calls/call-logger";
import { refreshQueue } from "@/components/queue/queue-context";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import { whatsappLink } from "@/lib/domain/phone";

/** Big Call / WhatsApp buttons, "Log a call" without dialling, and Reopen for closed leads. */
export function LeadCallActions({ lead, isClosed }: { lead: CallTarget; isClosed: boolean }) {
  const { startCall, logWithoutDialling } = useCallLogger();
  const [reopening, setReopening] = useState(false);

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Button size="lg" className="h-12 text-base sm:min-w-40" onClick={() => startCall(lead)}>
          <Phone aria-hidden /> Call
        </Button>
        <Button
          size="lg"
          variant="outline"
          className="h-12 text-base sm:min-w-40"
          render={<a href={whatsappLink(lead.phone)} target="_blank" rel="noopener noreferrer" />}
        >
          <MessageCircle aria-hidden /> WhatsApp
        </Button>
        <Button
          size="lg"
          variant="ghost"
          className={isClosed ? "h-12" : "col-span-2 h-12 sm:col-span-1"}
          onClick={() => logWithoutDialling(lead)}
        >
          <ClipboardPen aria-hidden /> Log a call
        </Button>
        {isClosed && (
          <Button size="lg" variant="ghost" className="h-12" onClick={() => setReopening(true)}>
            <RotateCcw aria-hidden /> Reopen lead
          </Button>
        )}
      </div>
      {reopening && <ReopenDialog leadId={lead.id} name={lead.fullName} onClose={() => setReopening(false)} />}
    </div>
  );
}

function ReopenDialog({ leadId, name, onClose }: { leadId: string; name: string; onClose: () => void }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function reopen() {
    setBusy(true);
    try {
      await apiFetch(`/api/leads/${leadId}/reopen`, { json: { note } });
      toast.success(`${name} is open again and back in the queue`);
      onClose();
      refreshQueue();
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not reopen.");
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reopen {name}?</DialogTitle>
          <DialogDescription>
            The lead goes back to its last open stage and into the Unattended queue. All history is kept.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          placeholder="Why? (optional, saved as a note)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          aria-label="Reason for reopening"
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={reopen} disabled={busy}>
            Reopen
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
