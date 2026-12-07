"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Eye, ImageUp, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import { postFile, postForImage, type UploadedImage } from "@/lib/client/upload";
import { fillNamed, type DesignLayer } from "@/lib/domain/wa-templates";
import { cn } from "@/lib/utils";

const FIELD_HINTS = ["name", "first_name", "centre", "program", "class", "city"];

function newLayer(n: number, baseWidth: number): DesignLayer {
  return {
    id: `t${Date.now().toString(36)}${n}`,
    text: n === 0 ? "Hi {{first_name}}!" : "Your text",
    x: 8,
    y: 10 + ((n * 14) % 70),
    w: 84,
    size: Math.round(baseWidth / 16),
    color: "#ffffff",
    weight: 700,
    align: "center",
  };
}

const fieldsIn = (layers: DesignLayer[]) => [
  ...new Set(layers.flatMap((l) => [...l.text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map((m) => m[1].trim()))),
];

/**
 * Personalised picture designer: a base picture with text boxes that can hold {{name}},
 * {{Course}} … Drag a box to move it. "Exact preview" renders it on the server, exactly as
 * recipients will get it.
 */
export function DesignEditor({
  initial,
}: {
  initial?: { id: string; name: string; baseImageId: string; width: number; height: number; layers: DesignLayer[] };
}) {
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? "");
  const [base, setBase] = useState(
    initial ? { id: initial.baseImageId, width: initial.width, height: initial.height } : null,
  );
  const [layers, setLayers] = useState<DesignLayer[]>(initial?.layers ?? []);
  const [selected, setSelected] = useState<string | null>(initial?.layers[0]?.id ?? null);
  const [samples, setSamples] = useState<Record<string, string>>({ name: "Asha Rao", first_name: "Asha" });
  const [busy, setBusy] = useState<null | "upload" | "save" | "preview">(null);
  const [exact, setExact] = useState<string | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [cw, setCw] = useState(600);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCw(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [base]);

  const sel = layers.find((l) => l.id === selected) ?? null;
  const update = (id: string, patch: Partial<DesignLayer>) =>
    setLayers((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const scale = base ? cw / base.width : 1;
  const fields = fieldsIn(layers);

  async function uploadBase(f: File) {
    setBusy("upload");
    try {
      const img = await postFile<UploadedImage>("/api/whatsapp/images", { file: f });
      setBase({ id: img.id, width: img.width, height: img.height });
      if (layers.length === 0) {
        const l = newLayer(0, img.width);
        setLayers([l]);
        setSelected(l.id);
      }
      if (!name) setName(f.name.replace(/\.(png|jpe?g)$/i, ""));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Upload failed.");
    } finally {
      setBusy(null);
      if (file.current) file.current.value = "";
    }
  }

  async function save() {
    if (!base) return;
    setBusy("save");
    try {
      const body = { name: name.trim(), baseImageId: base.id, layers };
      if (initial) {
        await apiFetch(`/api/whatsapp/designs/${initial.id}`, { method: "PATCH", json: body });
        toast.success("Design saved");
        router.refresh();
      } else {
        const res = await apiFetch<{ id: string }>("/api/whatsapp/designs", { json: body });
        toast.success("Design saved");
        router.push(`/whatsapp/designs/${res.id}`);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save.");
    } finally {
      setBusy(null);
    }
  }

  async function exactPreview() {
    if (!base) return;
    setBusy("preview");
    try {
      if (exact) URL.revokeObjectURL(exact);
      setExact(await postForImage("/api/whatsapp/designs/preview", { baseImageId: base.id, layers, fields: samples }));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Preview failed.");
    } finally {
      setBusy(null);
    }
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    const el = canvas.current;
    if (!d || !el) return;
    const r = el.getBoundingClientRect();
    const x = ((e.clientX - r.left - d.dx) / r.width) * 100;
    const y = ((e.clientY - r.top - d.dy) / r.height) * 100;
    update(d.id, {
      x: Math.round(Math.min(95, Math.max(0, x)) * 10) / 10,
      y: Math.round(Math.min(97, Math.max(0, y)) * 10) / 10,
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg"
        className="sr-only"
        onChange={(e) => e.target.files?.[0] && uploadBase(e.target.files[0])}
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-64 flex-1 flex-col gap-1.5">
          <Label htmlFor="d-name">Design name</Label>
          <Input id="d-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </div>
        <Button variant="outline" onClick={() => file.current?.click()} disabled={busy !== null}>
          {busy === "upload" ? <Loader2 className="animate-spin" aria-hidden /> : <ImageUp aria-hidden />}
          {base ? "Replace picture" : "Upload base picture"}
        </Button>
        <Button variant="outline" onClick={exactPreview} disabled={!base || busy !== null}>
          {busy === "preview" ? <Loader2 className="animate-spin" aria-hidden /> : <Eye aria-hidden />} Exact preview
        </Button>
        <Button onClick={save} disabled={!base || !name.trim() || busy !== null}>
          {busy === "save" && <Loader2 className="animate-spin" aria-hidden />} Save design
        </Button>
      </div>

      {!base ? (
        <button
          type="button"
          onClick={() => file.current?.click()}
          className="hover:bg-muted flex flex-col items-center gap-2 rounded-lg border-2 border-dashed p-12 text-sm"
        >
          <ImageUp className="size-7" aria-hidden />
          Upload a JPEG or PNG (up to 5 MB). Square (1080 × 1080) or 1.91:1 (1200 × 628) work best in WhatsApp.
        </button>
      ) : (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_18rem]">
          <div
            ref={canvas}
            className="relative w-full touch-none overflow-hidden rounded-lg border select-none"
            style={{ aspectRatio: `${base.width} / ${base.height}` }}
            onPointerMove={onPointerMove}
            onPointerUp={() => (drag.current = null)}
            onPointerLeave={() => (drag.current = null)}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/whatsapp/images/${base.id}`}
              alt=""
              className="absolute inset-0 h-full w-full"
              draggable={false}
            />
            {layers.map((l) => (
              <div
                key={l.id}
                role="button"
                tabIndex={0}
                aria-label={`Text box: ${l.text}`}
                onPointerDown={(e) => {
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  drag.current = { id: l.id, dx: e.clientX - r.left, dy: e.clientY - r.top };
                  setSelected(l.id);
                }}
                onKeyDown={(e) => {
                  const step = e.shiftKey ? 5 : 0.5;
                  const mv = {
                    ArrowLeft: [-step, 0],
                    ArrowRight: [step, 0],
                    ArrowUp: [0, -step],
                    ArrowDown: [0, step],
                  }[e.key];
                  if (mv) {
                    e.preventDefault();
                    update(l.id, { x: Math.max(0, l.x + mv[0]), y: Math.max(0, l.y + mv[1]) });
                  }
                }}
                className={cn(
                  "absolute cursor-move outline-offset-2",
                  selected === l.id
                    ? "outline-2 outline-sky-400 outline-dashed"
                    : "hover:outline-1 hover:outline-white/70 hover:outline-dashed",
                )}
                style={{
                  left: `${l.x}%`,
                  top: `${l.y}%`,
                  width: `${l.w}%`,
                  textAlign: l.align,
                  fontFamily: "'Noto Sans', system-ui, sans-serif",
                  fontSize: l.size * scale,
                  fontWeight: l.weight,
                  color: l.color,
                  lineHeight: 1.2,
                  whiteSpace: "pre-wrap",
                }}
              >
                {fillNamed(l.text, samples) || l.text}
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Text boxes</h3>
              <Button
                size="sm"
                variant="outline"
                disabled={layers.length >= 12}
                onClick={() => {
                  const l = newLayer(layers.length, base.width);
                  setLayers((ls) => [...ls, l]);
                  setSelected(l.id);
                }}
              >
                <Plus aria-hidden /> Add text
              </Button>
            </div>
            <ul className="flex flex-col gap-1">
              {layers.map((l) => (
                <li key={l.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(l.id)}
                    className={cn(
                      "w-full truncate rounded-md border px-2 py-1.5 text-left text-sm",
                      selected === l.id ? "border-primary bg-primary/5" : "hover:bg-muted",
                    )}
                  >
                    {l.text || "(empty)"}
                  </button>
                </li>
              ))}
            </ul>

            {sel && (
              <div className="flex flex-col gap-3 rounded-lg border p-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="l-text">Text</Label>
                  <Input
                    id="l-text"
                    value={sel.text}
                    maxLength={300}
                    onChange={(e) => update(sel.id, { text: e.target.value })}
                  />
                  <p className="text-muted-foreground text-xs">
                    Personalise with {FIELD_HINTS.map((f) => `{{${f}}}`).join(", ")} or any uploaded column, e.g.{" "}
                    {"{{Course}}"}.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="l-size">Size</Label>
                    <Input
                      id="l-size"
                      type="number"
                      min={8}
                      max={400}
                      value={sel.size}
                      onChange={(e) => update(sel.id, { size: Number(e.target.value) || 8 })}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="l-color">Colour</Label>
                    <Input
                      id="l-color"
                      type="color"
                      className="h-9 p-1"
                      value={sel.color}
                      onChange={(e) => update(sel.id, { color: e.target.value })}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="l-weight">Weight</Label>
                    <NativeSelect
                      id="l-weight"
                      value={String(sel.weight)}
                      onChange={(e) => update(sel.id, { weight: e.target.value === "400" ? 400 : 700 })}
                    >
                      <option value="700">Bold</option>
                      <option value="400">Regular</option>
                    </NativeSelect>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="l-align">Align</Label>
                    <NativeSelect
                      id="l-align"
                      value={sel.align}
                      onChange={(e) => update(sel.id, { align: e.target.value as DesignLayer["align"] })}
                    >
                      <option value="left">Left</option>
                      <option value="center">Centre</option>
                      <option value="right">Right</option>
                    </NativeSelect>
                  </div>
                  <div className="col-span-2 flex flex-col gap-1.5">
                    <Label htmlFor="l-w">Box width: {Math.round(sel.w)}%</Label>
                    <input
                      id="l-w"
                      type="range"
                      min={5}
                      max={100}
                      value={sel.w}
                      onChange={(e) => update(sel.id, { w: Number(e.target.value) })}
                    />
                  </div>
                </div>
                <p className="text-muted-foreground text-xs">
                  Drag the box on the picture, or use the arrow keys (Shift = bigger steps).
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive self-start"
                  onClick={() => {
                    setLayers((ls) => ls.filter((l) => l.id !== sel.id));
                    setSelected(null);
                  }}
                >
                  <Trash2 aria-hidden /> Remove text box
                </Button>
              </div>
            )}

            {fields.length > 0 && (
              <div className="flex flex-col gap-2 rounded-lg border p-3">
                <h3 className="text-sm font-semibold">Sample values</h3>
                {fields.map((f) => (
                  <div key={f} className="flex items-center gap-2">
                    <Label htmlFor={`s-${f}`} className="w-28 shrink-0 truncate text-xs">
                      {f}
                    </Label>
                    <Input
                      id={`s-${f}`}
                      value={samples[f] ?? ""}
                      onChange={(e) => setSamples((s) => ({ ...s, [f]: e.target.value }))}
                    />
                  </div>
                ))}
                <p className="text-muted-foreground text-xs">
                  Try a long name, and one in Hindi or Bengali, to check it fits.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      <Dialog open={!!exact} onOpenChange={(o) => !o && setExact(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Exact preview</DialogTitle>
            <DialogDescription>
              Rendered by the server, exactly as a recipient with these sample values gets it.
            </DialogDescription>
          </DialogHeader>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {exact && <img src={exact} alt="Rendered design" className="w-full rounded-md border" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
