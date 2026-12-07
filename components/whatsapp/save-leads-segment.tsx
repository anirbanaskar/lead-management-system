"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { MessageCircle } from "lucide-react";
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
import { apiFetch, ApiError } from "@/lib/client/api-fetch";

/** Leads list → "Save as WhatsApp segment": keeps the current filters (re-evaluated at send time). */
export function SaveLeadsSegment({ total }: { total: number }) {
  const router = useRouter();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const res = await apiFetch<{ id: string; count: number }>("/api/whatsapp/segments", {
        json: { name: name.trim(), query: params.toString() },
      });
      toast.success(`Segment saved (${res.count.toLocaleString("en-IN")} leads)`);
      setOpen(false);
      router.push(`/whatsapp/segments/${res.id}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="outline" size="lg" onClick={() => setOpen(true)}>
        <MessageCircle aria-hidden /> WhatsApp segment
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save as WhatsApp segment</DialogTitle>
            <DialogDescription>
              Saves the current filters ({total.toLocaleString("en-IN")} lead{total === 1 ? "" : "s"} now). When a
              campaign is sent, the leads are worked out again, so new matching leads are included and changed ones drop
              out. Opted-out numbers are skipped.
            </DialogDescription>
          </DialogHeader>
          <form
            id="save-seg"
            className="flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) void save();
            }}
          >
            <Label htmlFor="lead-seg-name">Segment name</Label>
            <Input
              id="lead-seg-name"
              value={name}
              maxLength={120}
              placeholder="e.g. NEET Class 11 — North, not admitted"
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </form>
          <DialogFooter>
            <Button type="submit" form="save-seg" disabled={busy || !name.trim()}>
              Save segment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
