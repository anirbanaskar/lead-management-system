"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { CSRF_COOKIE_NAMES, CSRF_HEADER } from "@/lib/auth/cookies";

function csrfToken(): string | null {
  for (const part of document.cookie.split("; ")) {
    const eq = part.indexOf("=");
    if ((CSRF_COOKIE_NAMES as readonly string[]).includes(part.slice(0, eq))) {
      return decodeURIComponent(part.slice(eq + 1));
    }
  }
  return null;
}

type UploadResponse =
  { jobId: string } | { needsSheet: true; sheets: { name: string; rows: number }[] } | { error: { message: string } };

/** Step 1: pick a CSV/XLSX file (and a sheet when the workbook has several). */
export function ImportUpload() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<{ name: string; rows: number }[] | null>(null);
  const [sheet, setSheet] = useState("");
  const [busy, setBusy] = useState(false);

  async function upload(f: File, chosenSheet?: string) {
    setBusy(true);
    try {
      const form = new FormData();
      form.set("file", f);
      if (chosenSheet) form.set("sheet", chosenSheet);
      const headers = new Headers();
      const token = csrfToken();
      if (token) headers.set(CSRF_HEADER, token);
      const res = await fetch("/api/imports", { method: "POST", body: form, headers, credentials: "same-origin" });
      const data = (await res.json().catch(() => null)) as UploadResponse | null;
      if (!res.ok || !data || "error" in data) {
        toast.error(data && "error" in data ? data.error.message : `Upload failed (${res.status}).`);
        return;
      }
      if ("needsSheet" in data) {
        setSheets(data.sheets);
        setSheet(data.sheets[0]?.name ?? "");
        return;
      }
      router.push(`/imports/${data.jobId}`);
    } catch {
      toast.error("Network error. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function onPick(f: File | undefined) {
    if (!f) return;
    setFile(f);
    setSheets(null);
    void upload(f);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>New import</CardTitle>
        <CardDescription>
          CSV or Excel (.xlsx), up to 10 MB / 20,000 rows. You’ll match the columns and check a preview before anything
          is saved.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div
          className="hover:bg-muted/50 flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center"
          onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            onPick(e.dataTransfer.files[0]);
          }}
        >
          <FileSpreadsheet className="text-muted-foreground size-8" aria-hidden />
          <p className="text-sm">{file ? <span className="font-medium">{file.name}</span> : "Drop a file here, or"}</p>
          <Button type="button" variant="outline" disabled={busy}>
            <Upload aria-hidden /> {busy ? "Reading file…" : file ? "Choose another file" : "Choose file"}
          </Button>
          <input
            ref={input}
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            onChange={(e) => {
              onPick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>

        {sheets && file && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-60 flex-1 flex-col gap-1.5">
              <Label htmlFor="imp-sheet">This workbook has several sheets. Which one?</Label>
              <NativeSelect id="imp-sheet" value={sheet} onChange={(e) => setSheet(e.target.value)}>
                {sheets.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name} ({s.rows.toLocaleString("en-IN")} rows)
                  </option>
                ))}
              </NativeSelect>
            </div>
            <Button disabled={busy || !sheet} onClick={() => upload(file, sheet)}>
              Continue
            </Button>
          </div>
        )}

        <p className="text-muted-foreground text-xs">
          Not sure about the format? Download the template:{" "}
          <a
            className="text-primary underline-offset-4 hover:underline"
            href="/api/imports/template?format=xlsx"
            download
          >
            Excel
          </a>{" "}
          ·{" "}
          <a
            className="text-primary underline-offset-4 hover:underline"
            href="/api/imports/template?format=csv"
            download
          >
            CSV
          </a>
        </p>
      </CardContent>
    </Card>
  );
}
