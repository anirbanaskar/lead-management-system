"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Archive, ArchiveRestore, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";

export function SegmentActions({
  id,
  name,
  archived,
  canEdit,
}: {
  id: string;
  name: string;
  archived: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);

  async function patch(json: Record<string, unknown>, ok: string) {
    setBusy(true);
    try {
      await apiFetch(`/api/whatsapp/segments/${id}`, { method: "PATCH", json });
      toast.success(ok);
      setEditing(false);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    return (
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim() && value.trim() !== name) void patch({ name: value.trim() }, "Renamed");
        }}
      >
        <Input
          aria-label="Segment name"
          value={value}
          maxLength={120}
          onChange={(e) => setValue(e.target.value)}
          className="w-72"
          autoFocus
        />
        <Button type="submit" disabled={busy || !value.trim() || value.trim() === name}>
          Save
        </Button>
        <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </form>
    );
  }
  if (!canEdit) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => setEditing(true)}>
        <Pencil aria-hidden /> Rename
      </Button>
      <Button
        variant="outline"
        disabled={busy}
        onClick={() => patch({ archived: !archived }, archived ? "Segment restored" : "Segment archived")}
      >
        {archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />} {archived ? "Restore" : "Archive"}
      </Button>
    </div>
  );
}
