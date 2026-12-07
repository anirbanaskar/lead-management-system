"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";

/** Admin controls on the lead page: owner and stage. */
export function LeadAdminActions({
  leadId,
  assignedTo,
  stageId,
  callers,
  stages,
}: {
  leadId: string;
  assignedTo: string | null;
  stageId: string;
  callers: { id: string; name: string }[];
  stages: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(stageId);
  const [reason, setReason] = useState("");

  async function run(path: string, json: unknown, ok: string) {
    setBusy(true);
    try {
      await apiFetch(path, { json });
      toast.success(ok);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="assign">Caller</Label>
        <NativeSelect
          id="assign"
          value={assignedTo ?? "unassigned"}
          disabled={busy}
          onChange={(e) => run(`/api/leads/${leadId}/assign`, { assignTo: e.target.value }, "Owner updated")}
        >
          <option value="unassigned">Unassigned</option>
          {assignedTo && !callers.some((c) => c.id === assignedTo) && <option value={assignedTo}>Current owner</option>}
          {callers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>
      </div>
      <form
        className="flex flex-col gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          run(`/api/leads/${leadId}/stage`, { stageId: stage, reason: reason || null }, "Stage updated").then(() =>
            setReason(""),
          );
        }}
      >
        <Label htmlFor="stage">Stage</Label>
        <NativeSelect id="stage" value={stage} disabled={busy} onChange={(e) => setStage(e.target.value)}>
          {stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </NativeSelect>
        {stage !== stageId && (
          <>
            <Textarea
              placeholder="Why? (optional, saved as a note)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              aria-label="Reason for stage change"
            />
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={busy}>
                Move stage
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setStage(stageId)}>
                Cancel
              </Button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}

export function NoteForm({ leadId }: { leadId: string }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/leads/${leadId}/notes`, { json: { body } });
      setBody("");
      toast.success("Note added");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not add the note.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <Label htmlFor="note" className="sr-only">
        Add a note
      </Label>
      <Textarea id="note" placeholder="Add a note…" value={body} onChange={(e) => setBody(e.target.value)} rows={2} />
      <div>
        <Button type="submit" size="sm" disabled={busy || !body.trim()}>
          Add note
        </Button>
      </div>
    </form>
  );
}
