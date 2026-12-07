"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { FileUp, Loader2, Upload } from "lucide-react";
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
import { NativeSelect } from "@/components/ui/native-select";
import { CSRF_HEADER } from "@/lib/auth/cookies";
import { ApiError, readCsrfCookie } from "@/lib/client/api-fetch";
import type { UploadPreview } from "@/lib/services/whatsapp";

async function postForm<T>(form: FormData): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api/whatsapp/segments/upload", {
      method: "POST",
      body: form,
      headers: { [CSRF_HEADER]: readCsrfCookie() ?? "" },
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError("Network error. Check your connection and try again.", 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error?.message ?? `Upload failed (${res.status}).`, res.status);
  return data as T;
}

/** Upload a CSV / Excel list of numbers → check the columns → save as a segment. */
export function SegmentUpload() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<UploadPreview | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  function reset() {
    setFile(null);
    setPreview(null);
    setName("");
    if (input.current) input.current.value = "";
  }

  async function loadPreview(f: File, columns?: { phoneColumn?: string; nameColumn?: string | null }) {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("file", f);
      fd.set("mode", "preview");
      if (columns?.phoneColumn) fd.set("phoneColumn", columns.phoneColumn);
      if (columns && "nameColumn" in columns) fd.set("nameColumn", columns.nameColumn ?? "");
      const p = await postForm<UploadPreview>(fd);
      setPreview(p);
      setName((n) => n || f.name.replace(/\.(csv|xlsx|txt)$/i, ""));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not read the file.");
      reset();
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    if (!file || !preview?.phoneColumn) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("file", file);
      fd.set("mode", "create");
      fd.set("name", name.trim());
      fd.set("phoneColumn", preview.phoneColumn);
      fd.set("nameColumn", preview.nameColumn ?? "");
      const res = await postForm<{ id: string }>(fd);
      toast.success(`Segment saved with ${preview.valid.toLocaleString("en-IN")} numbers`);
      setOpen(false);
      reset();
      router.push(`/whatsapp/segments/${res.id}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="lg" onClick={() => setOpen(true)}>
        <Upload aria-hidden /> Upload numbers
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) reset();
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>New segment from a file</DialogTitle>
            <DialogDescription>
              CSV or Excel (.xlsx), up to 20,000 rows. One column must have mobile numbers (any format: 98765 43210,
              +91…, 0…). Other columns (name, centre, course …) can be used in messages and images.
            </DialogDescription>
          </DialogHeader>

          <input
            ref={input}
            type="file"
            accept=".csv,.xlsx,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setFile(f);
              void loadPreview(f);
            }}
          />

          {!preview ? (
            <button
              type="button"
              onClick={() => input.current?.click()}
              disabled={busy}
              className="hover:bg-muted flex flex-col items-center gap-2 rounded-lg border-2 border-dashed p-10 text-sm"
            >
              {busy ? (
                <Loader2 className="size-6 animate-spin" aria-hidden />
              ) : (
                <FileUp className="size-6" aria-hidden />
              )}
              {busy ? "Reading the file…" : "Choose a file"}
            </button>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="flex flex-col gap-1.5 sm:col-span-3">
                  <Label htmlFor="seg-name">Segment name</Label>
                  <Input id="seg-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="seg-phone">Mobile number column</Label>
                  <NativeSelect
                    id="seg-phone"
                    value={preview.phoneColumn ?? ""}
                    disabled={busy}
                    onChange={(e) =>
                      file && loadPreview(file, { phoneColumn: e.target.value, nameColumn: preview.nameColumn })
                    }
                  >
                    {!preview.phoneColumn && <option value="">Pick a column</option>}
                    {preview.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="seg-namecol">Name column</Label>
                  <NativeSelect
                    id="seg-namecol"
                    value={preview.nameColumn ?? ""}
                    disabled={busy}
                    onChange={(e) =>
                      file &&
                      loadPreview(file, {
                        phoneColumn: preview.phoneColumn ?? undefined,
                        nameColumn: e.target.value || null,
                      })
                    }
                  >
                    <option value="">None</option>
                    {preview.headers
                      .filter((h) => h !== preview.phoneColumn)
                      .map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                  </NativeSelect>
                </div>
                <dl className="flex flex-col justify-end gap-0.5 text-sm">
                  <div>
                    <dt className="inline font-medium">{preview.valid.toLocaleString("en-IN")}</dt>{" "}
                    <dd className="inline">numbers to save</dd>
                  </div>
                  {(preview.invalid > 0 || preview.duplicates > 0) && (
                    <div className="text-muted-foreground text-xs">
                      {preview.invalid > 0 && `${preview.invalid} invalid`}
                      {preview.invalid > 0 && preview.duplicates > 0 && " · "}
                      {preview.duplicates > 0 && `${preview.duplicates} repeated`} (skipped)
                    </div>
                  )}
                </dl>
              </div>

              <div className="max-h-56 overflow-auto rounded-md border text-xs">
                <table className="w-full">
                  <thead className="bg-muted sticky top-0">
                    <tr>
                      {preview.headers.slice(0, 8).map((h) => (
                        <th
                          key={h}
                          className={`px-2 py-1.5 text-left font-medium whitespace-nowrap ${h === preview.phoneColumn ? "text-primary" : ""}`}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.sample.map((r, i) => (
                      <tr key={i} className="border-t">
                        {preview.headers.slice(0, 8).map((h) => (
                          <td key={h} className="max-w-40 truncate px-2 py-1">
                            {r[h] ?? ""}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-muted-foreground text-xs">
                {preview.rowCount.toLocaleString("en-IN")} rows in {preview.fileName}. Numbers already in the CRM are
                linked to their lead; new numbers are not added as leads.
              </p>
            </div>
          )}

          <DialogFooter>
            {preview && (
              <Button variant="ghost" onClick={reset} disabled={busy}>
                Choose another file
              </Button>
            )}
            <Button onClick={create} disabled={busy || !preview?.phoneColumn || preview.valid === 0 || !name.trim()}>
              {busy && preview ? <Loader2 className="animate-spin" aria-hidden /> : null} Save segment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
