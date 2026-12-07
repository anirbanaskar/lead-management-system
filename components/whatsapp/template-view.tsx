"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Archive, ArchiveRestore, ImageUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { TemplateStatusBadge } from "@/components/whatsapp/template-status";
import { WaBubble } from "@/components/whatsapp/wa-bubble";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import { postFile, type UploadedImage } from "@/lib/client/upload";
import type { WaTemplateRow } from "@/lib/db/queries/wa-campaigns";
import { fillNumbered, varNumbers } from "@/lib/domain/wa-templates";
import { fmtDateTime } from "@/lib/format";

/** A submitted / approved / imported template: read-only, plus the picture choice for image headers. */
export function TemplateView({
  t,
  designs,
  canManage,
}: {
  t: WaTemplateRow;
  designs: { id: string; name: string }[];
  canManage: boolean;
}) {
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"static" | "dynamic">(t.headerImageMode ?? "static");
  const [designId, setDesignId] = useState(t.designId ?? "");
  const [busy, setBusy] = useState(false);

  async function setImage(json: Record<string, unknown>) {
    setBusy(true);
    try {
      await apiFetch(`/api/whatsapp/templates/${t.id}/image`, { json });
      toast.success("Picture saved");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  const examples = varNumbers(t.body).map((n, i) => t.examples.body?.[i] || `{{${n}}}`);
  const designName = designs.find((d) => d.id === t.designId)?.name ?? t.designName;

  return (
    <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex flex-col gap-4">
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-muted-foreground text-xs">Status</dt>
            <dd>
              <TemplateStatusBadge status={t.status} />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Category</dt>
            <dd>{t.category === "UTILITY" ? "Utility" : "Marketing"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Language</dt>
            <dd>{t.language}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">{t.imported ? "Made in" : "Submitted"}</dt>
            <dd>{t.imported ? "WhatsApp Manager" : fmtDateTime(t.submittedAt)}</dd>
          </div>
        </dl>
        {t.status === "pending" && (
          <p className="text-muted-foreground text-sm">
            Meta is reviewing it — usually minutes, sometimes up to a day. The status updates by itself.
          </p>
        )}
        {(t.status === "paused" || t.status === "disabled") && (
          <p className="text-sm">
            Meta {t.status === "paused" ? "paused" : "disabled"} this template, usually because people blocked or
            reported it. Campaigns using it stop. Make a new template with different wording.
          </p>
        )}

        {t.headerType === "image" && canManage && (
          <section className="flex flex-col gap-3 rounded-lg border p-3">
            <div>
              <h3 className="text-sm font-semibold">Picture sent with this template</h3>
              <p className="text-muted-foreground text-xs">
                Meta approved the layout; you choose the picture. Changing it doesn&apos;t need a new approval.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant={mode === "static" ? "secondary" : "outline"} onClick={() => setMode("static")}>
                Same for everyone
              </Button>
              <Button
                size="sm"
                variant={mode === "dynamic" ? "secondary" : "outline"}
                onClick={() => setMode("dynamic")}
              >
                Personalised
              </Button>
            </div>
            {mode === "static" ? (
              <div>
                <input
                  ref={file}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="sr-only"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setBusy(true);
                    try {
                      const img = await postFile<UploadedImage>("/api/whatsapp/images", { file: f });
                      await setImage({ headerImageMode: "static", headerImageId: img.id });
                    } catch (err) {
                      toast.error(err instanceof ApiError ? err.message : "Upload failed.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
                <Button variant="outline" onClick={() => file.current?.click()} disabled={busy}>
                  {busy ? <Loader2 className="animate-spin" aria-hidden /> : <ImageUp aria-hidden />} Upload picture
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="tv-design">Design</Label>
                  <NativeSelect
                    id="tv-design"
                    className="w-64"
                    value={designId}
                    onChange={(e) => setDesignId(e.target.value)}
                  >
                    <option value="">Choose…</option>
                    {designs.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <Button disabled={busy || !designId} onClick={() => setImage({ headerImageMode: "dynamic", designId })}>
                  Use this design
                </Button>
              </div>
            )}
          </section>
        )}

        {canManage && (
          <div>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={async () => {
                await apiFetch(`/api/whatsapp/templates/${t.id}/archive`, { json: { archived: !t.archivedAt } }).catch(
                  () => {},
                );
                router.refresh();
              }}
            >
              {t.archivedAt ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}{" "}
              {t.archivedAt ? "Restore" : "Archive"}
            </Button>
          </div>
        )}
      </div>

      <aside className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Preview (example values)</h3>
        <WaBubble
          header={t.headerType === "text" ? fillNumbered(t.headerText ?? "", [t.examples.header ?? "{{1}}"]) : null}
          imageUrl={
            t.headerType === "image" && t.headerImageMode === "static" && t.headerImageId
              ? `/api/whatsapp/images/${t.headerImageId}`
              : null
          }
          imagePlaceholder={
            t.headerType === "image"
              ? t.headerImageMode === "dynamic"
                ? `Personalised: ${designName ?? "design"}`
                : "No picture chosen yet"
              : undefined
          }
          body={fillNumbered(t.body, examples)}
          footer={t.footer}
          buttons={t.buttons}
        />
      </aside>
    </div>
  );
}
