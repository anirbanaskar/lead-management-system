"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { BellOff, BellRing, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

/** "Add numbers" — paste one or many numbers to stop campaign messages to them. */
export function AddOptOuts() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [phones, setPhones] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState<string[]>([]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await apiFetch<{ added: number; already: number; invalid: string[] }>("/api/whatsapp/opt-outs", {
        json: { phones, note },
      });
      const parts = [`${r.added.toLocaleString("en-IN")} added`];
      if (r.already) parts.push(`${r.already.toLocaleString("en-IN")} already on the list`);
      toast.success(parts.join(", "));
      if (r.invalid.length) {
        setInvalid(r.invalid);
        setPhones(r.invalid.join("\n"));
      } else {
        setOpen(false);
        setPhones("");
        setNote("");
      }
      router.refresh();
    } catch (err) {
      toast.error(errText(err, "Could not add the numbers."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="lg" onClick={() => setOpen(true)}>
        <Plus aria-hidden /> Add numbers
      </Button>
      {open && (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Stop campaign messages</DialogTitle>
              <DialogDescription>
                These numbers won&apos;t get any WhatsApp campaign, including ones already sending. Use it when someone
                asks by phone, email or in person.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={submit} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="oo-phones">Mobile numbers</Label>
                <Textarea
                  id="oo-phones"
                  rows={5}
                  value={phones}
                  onChange={(e) => {
                    setPhones(e.target.value);
                    setInvalid([]);
                  }}
                  placeholder={"98765 43210\n+91 91234 56789"}
                  required
                  autoFocus
                  aria-describedby={invalid.length ? "oo-invalid" : undefined}
                />
                {invalid.length > 0 ? (
                  <p id="oo-invalid" className="text-destructive text-xs">
                    {invalid.length === 1 ? "This doesn't" : `These ${invalid.length} don't`} look like mobile numbers.
                    Fix or remove them.
                  </p>
                ) : (
                  <p className="text-muted-foreground text-xs">One per line, or separated by commas.</p>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="oo-note">Note (optional)</Label>
                <Input
                  id="oo-note"
                  value={note}
                  maxLength={300}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Asked on a call, 7 Dec"
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || !phones.trim()}>
                  Add to opt-out list
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

/** "Allow again" on one opt-out row — asks why (kept in the audit log). */
export function AllowAgain({ phone, display }: { phone: string; display: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch("/api/whatsapp/opt-outs/remove", { json: { phone, reason } });
      toast.success(`${display} can get campaign messages again`);
      setOpen(false);
      router.refresh();
    } catch (err) {
      toast.error(errText(err, "Could not change that."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <BellRing aria-hidden /> Allow again
      </Button>
      {open && (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Allow messages to {display} again?</DialogTitle>
              <DialogDescription>
                Only do this if the person has clearly asked to hear from you again. If they reply STOP later,
                they&apos;re opted out automatically.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={submit} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="oo-reason">Why</Label>
                <Textarea
                  id="oo-reason"
                  rows={2}
                  value={reason}
                  maxLength={300}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Parent asked on 7 Dec call to get batch updates"
                  required
                  autoFocus
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || reason.trim().length < 3}>
                  Allow again
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

/** On a lead: stop WhatsApp campaign messages to its number. */
export function LeadOptOutButton({ leadId }: { leadId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function stop() {
    if (!window.confirm("Stop all WhatsApp campaign messages to this number?")) return;
    setBusy(true);
    try {
      await apiFetch(`/api/leads/${leadId}/whatsapp-opt-out`, { method: "POST" });
      toast.success("Opted out of WhatsApp campaigns");
      router.refresh();
    } catch (err) {
      toast.error(errText(err, "Could not change that."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button variant="ghost" size="sm" disabled={busy} onClick={stop}>
      <BellOff aria-hidden /> Stop WhatsApp campaigns
    </Button>
  );
}
