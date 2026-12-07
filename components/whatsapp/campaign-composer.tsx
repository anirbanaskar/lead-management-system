"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { CalendarClock, CircleAlert, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { WaBubble } from "@/components/whatsapp/wa-bubble";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import { postForImage } from "@/lib/client/upload";
import type { WaTemplateRow } from "@/lib/db/queries/wa-campaigns";
import { formatPhone } from "@/lib/domain/phone";
import { templateVarSlots, varNumbers, type CampaignMapping, type VarSource } from "@/lib/domain/wa-templates";
import type { CampaignPreview } from "@/lib/services/wa-campaigns";

const FIELD_LABEL: Record<string, string> = {
  name: "Name",
  first_name: "First name",
  phone: "Mobile number",
  centre: "Centre",
  class: "Class",
  program: "Program",
  city: "City",
  stage: "Stage",
  source: "Source",
};
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

function VarPicker({
  label,
  value,
  fields,
  onChange,
}: {
  label: string;
  value: VarSource | undefined;
  fields: string[];
  onChange: (v: VarSource) => void;
}) {
  const src = value ?? { source: "field", value: "" };
  return (
    <div className="grid gap-2 rounded-md border p-2 sm:grid-cols-[5rem_minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
      <span className="font-mono text-xs">{label}</span>
      <NativeSelect
        aria-label={`${label} comes from`}
        value={src.source === "text" ? "__text" : src.value}
        onChange={(e) =>
          onChange(
            e.target.value === "__text"
              ? { source: "text", value: "" }
              : { source: "field", value: e.target.value, fallback: src.fallback },
          )
        }
      >
        <option value="">Choose…</option>
        {fields.map((f) => (
          <option key={f} value={f}>
            {FIELD_LABEL[f] ?? f}
          </option>
        ))}
        <option value="__text">Fixed text…</option>
      </NativeSelect>
      {src.source === "text" ? (
        <Input
          aria-label={`${label} text`}
          value={src.value}
          placeholder="e.g. 14 December (can include {{name}})"
          onChange={(e) => onChange({ source: "text", value: e.target.value })}
        />
      ) : (
        <Input
          aria-label={`${label} if empty`}
          value={src.fallback ?? ""}
          placeholder="If empty, use… (e.g. Student)"
          onChange={(e) => onChange({ ...src, fallback: e.target.value })}
        />
      )}
    </div>
  );
}

function defaultMapping(t: WaTemplateRow | undefined, fields: string[]): CampaignMapping {
  if (!t) return { body: [] };
  const slots = templateVarSlots(t);
  const pick = (i: number): VarSource =>
    i === 0 && fields.includes("first_name")
      ? { source: "field", value: "first_name", fallback: "Student" }
      : { source: "field", value: "" };
  return {
    body: Array.from({ length: slots.body }, (_, i) => pick(i)),
    ...(slots.header ? { header: { source: "text" as const, value: "" } } : {}),
    ...(slots.url ? { url: { source: "text" as const, value: "" } } : {}),
  };
}

export function CampaignComposer({
  initial,
  segments,
  templates,
}: {
  initial?: { id: string; name: string; segmentId: string; templateId: string; mapping: CampaignMapping };
  segments: { id: string; name: string; memberCount: number }[];
  templates: WaTemplateRow[];
}) {
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? "");
  const [segmentId, setSegmentId] = useState(initial?.segmentId ?? "");
  const [templateId, setTemplateId] = useState(initial?.templateId ?? "");
  const [mapping, setMapping] = useState<CampaignMapping>(initial?.mapping ?? { body: [] });
  // The preview belongs to one (segment, template, mapping) choice; stale ones are ignored.
  const [previewState, setPreviewState] = useState<{ key: string; data: CampaignPreview } | null>(null);
  const [loading, setLoading] = useState(false);
  const [imageState, setImageState] = useState<{ key: string; urls: Record<number, string> }>({ key: "", urls: {} });
  const [busy, setBusy] = useState<null | "save" | "send">(null);
  const [confirm, setConfirm] = useState<null | "now" | "schedule">(null);
  const [when, setWhen] = useState("");

  const template = templates.find((t) => t.id === templateId);
  const slots = template ? templateVarSlots(template) : null;
  const mappingKey = JSON.stringify(mapping);
  const choiceKey = segmentId && templateId ? `${segmentId}|${templateId}` : "";
  const preview = previewState && choiceKey && previewState.key.startsWith(`${choiceKey}|`) ? previewState.data : null;
  const fields = preview?.fields ?? ["name", "first_name", "phone"];

  // Fresh preview (recipients, cost, samples) whenever the choices change.
  useEffect(() => {
    if (!segmentId || !templateId) return;
    const key = `${segmentId}|${templateId}|${mappingKey}`;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const p = await apiFetch<CampaignPreview>("/api/whatsapp/campaigns/preview", {
          json: { segmentId, templateId, mapping: JSON.parse(mappingKey) },
        });
        setPreviewState({ key, data: p });
      } catch (err) {
        toast.error(err instanceof ApiError ? err.message : "Preview failed.");
      } finally {
        setLoading(false);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [segmentId, templateId, mappingKey]);

  // Pictures for the sample messages.
  const sampleKey = `${template?.id}|${JSON.stringify(preview?.samples.map((s) => s.fields) ?? [])}`;
  const images = imageState.key === sampleKey ? imageState.urls : {};
  useEffect(() => {
    if (!template || template.headerType !== "image" || !preview) return;
    let cancelled = false;
    preview.samples.forEach(async (s, i) => {
      try {
        const url = await postForImage("/api/whatsapp/campaigns/preview-image", {
          templateId: template.id,
          fields: s.fields,
        });
        if (!cancelled)
          setImageState((st) => ({ key: sampleKey, urls: { ...(st.key === sampleKey ? st.urls : {}), [i]: url } }));
      } catch {
        /* the placeholder stays */
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sampleKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const input = useMemo(
    () => ({ name: name.trim(), segmentId, templateId, mapping }),
    [name, segmentId, templateId, mapping],
  );

  async function saveDraft(): Promise<string | null> {
    try {
      if (initial) {
        await apiFetch(`/api/whatsapp/campaigns/${initial.id}`, { method: "PATCH", json: input });
        return initial.id;
      }
      const res = await apiFetch<{ id: string }>("/api/whatsapp/campaigns", { json: input });
      return res.id;
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not save.");
      return null;
    }
  }

  async function launch(kind: "now" | "schedule") {
    setBusy("send");
    try {
      const id = await saveDraft();
      if (!id) return;
      const at = kind === "now" ? "now" : `${when}:00+05:30`;
      const res = await apiFetch<{ status: string; queued?: number }>(`/api/whatsapp/campaigns/${id}/launch`, {
        json: { when: at },
      });
      toast.success(
        res.status === "scheduled" ? "Campaign scheduled" : `Sending to ${res.queued?.toLocaleString("en-IN")} people`,
      );
      router.push(`/whatsapp/campaigns/${id}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not start.");
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  const ready = !!name.trim() && !!preview && !preview.problem && preview.willSend > 0 && !loading;
  const templateNums = template ? varNumbers(template.body) : [];

  return (
    <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex flex-col gap-5">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="flex flex-col gap-1.5 sm:col-span-3">
            <Label htmlFor="c-name">Campaign name</Label>
            <Input
              id="c-name"
              value={name}
              maxLength={120}
              placeholder="e.g. NEET scholarship test — Dec"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-3 md:col-span-1">
            <Label htmlFor="c-seg">Send to (segment)</Label>
            <NativeSelect id="c-seg" value={segmentId} onChange={(e) => setSegmentId(e.target.value)}>
              <option value="">Choose a segment…</option>
              {segments.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.memberCount.toLocaleString("en-IN")})
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-3 md:col-span-2">
            <Label htmlFor="c-tpl">Template</Label>
            <NativeSelect
              id="c-tpl"
              value={templateId}
              onChange={(e) => {
                setTemplateId(e.target.value);
                setMapping(
                  defaultMapping(
                    templates.find((t) => t.id === e.target.value),
                    fields,
                  ),
                );
              }}
            >
              <option value="">Choose an approved template…</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.language}) · {t.category === "UTILITY" ? "Utility" : "Marketing"}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>

        {template && slots && (slots.body > 0 || slots.header || slots.url) && (
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">Fill in the variables</h3>
            {slots.header && (
              <VarPicker
                label="Header {{1}}"
                value={mapping.header}
                fields={fields}
                onChange={(v) => setMapping((m) => ({ ...m, header: v }))}
              />
            )}
            {templateNums.map((n, i) => (
              <VarPicker
                key={n}
                label={`{{${n}}}`}
                value={mapping.body[i]}
                fields={fields}
                onChange={(v) => setMapping((m) => ({ ...m, body: Object.assign([...m.body], { [i]: v }) }))}
              />
            ))}
            {slots.url && (
              <VarPicker
                label="Link end"
                value={mapping.url}
                fields={fields}
                onChange={(v) => setMapping((m) => ({ ...m, url: v }))}
              />
            )}
          </section>
        )}

        {preview && (
          <section className="flex flex-col gap-3 rounded-lg border p-3">
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-muted-foreground text-xs">In the segment</dt>
                <dd className="text-lg font-semibold tabular-nums">{preview.recipients.toLocaleString("en-IN")}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">Opted out (skipped)</dt>
                <dd className="text-lg font-semibold tabular-nums">{preview.optedOut.toLocaleString("en-IN")}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">Will be sent</dt>
                <dd className="text-lg font-semibold tabular-nums">{preview.willSend.toLocaleString("en-IN")}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">Estimated cost</dt>
                <dd className="text-lg font-semibold tabular-nums">{inr(preview.estimatedCost)}</dd>
              </div>
            </dl>
            <p className="text-muted-foreground text-xs">
              {inr(preview.costPerMessage)} per delivered message (estimate; Meta bills only delivered messages).{" "}
              {preview.dailyLeft !== null &&
                `Your daily limit left today: ${preview.dailyLeft.toLocaleString("en-IN")}. `}
              {preview.accountLeft !== null &&
                `The number can still reach ${preview.accountLeft.toLocaleString("en-IN")} people in the next 24 hours. `}
              {preview.days > 1 &&
                `At these limits it takes about ${preview.days} days; the rest is sent automatically each day.`}
            </p>
            {preview.problem && (
              <Alert variant="destructive">
                <CircleAlert aria-hidden />
                <AlertDescription>{preview.problem}</AlertDescription>
              </Alert>
            )}
          </section>
        )}

        <div className="flex flex-wrap items-end gap-2">
          <Button
            variant="outline"
            disabled={busy !== null || !name.trim() || !segmentId || !templateId}
            onClick={async () => {
              setBusy("save");
              const id = await saveDraft();
              setBusy(null);
              if (id) {
                toast.success("Draft saved");
                if (!initial) router.push(`/whatsapp/campaigns/${id}`);
              }
            }}
          >
            {busy === "save" && <Loader2 className="animate-spin" aria-hidden />} Save draft
          </Button>
          <Button disabled={!ready || busy !== null} onClick={() => setConfirm("now")}>
            <Send aria-hidden /> Send now
          </Button>
          <div className="flex items-end gap-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="c-when" className="text-xs">
                or schedule (IST)
              </Label>
              <Input
                id="c-when"
                type="datetime-local"
                className="w-56"
                value={when}
                onChange={(e) => setWhen(e.target.value)}
              />
            </div>
            <Button
              variant="outline"
              disabled={!ready || !when || busy !== null}
              onClick={() => setConfirm("schedule")}
            >
              <CalendarClock aria-hidden /> Schedule
            </Button>
          </div>
        </div>
      </div>

      <aside className="flex flex-col gap-3 2xl:sticky 2xl:top-20 2xl:self-start">
        <h3 className="text-sm font-semibold">
          What recipients get {loading && <Loader2 className="inline size-3 animate-spin" aria-hidden />}
        </h3>
        {!template || !preview ? (
          <p className="text-muted-foreground text-sm">Choose a segment and a template to see real previews.</p>
        ) : preview.samples.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nobody to send to.</p>
        ) : (
          preview.samples.map((s, i) => (
            <div key={s.phone} className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">
                {s.name ?? "—"} · {formatPhone(s.phone)}
              </span>
              <WaBubble
                header={s.header}
                imageUrl={images[i] ?? null}
                imagePlaceholder={template.headerType === "image" ? "Loading picture…" : undefined}
                body={s.body}
                footer={s.footer}
                buttons={template.buttons}
              />
            </div>
          ))
        )}
      </aside>

      <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "now" ? "Send this campaign now?" : "Schedule this campaign?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {preview?.willSend.toLocaleString("en-IN")} people will get “{template?.name}”
              {confirm === "schedule" && when ? ` on ${when.replace("T", " at ")} IST` : ""}, costing about{" "}
              {inr(preview?.estimatedCost ?? 0)}. Messages that have gone out can&apos;t be called back.
              {confirm === "schedule" && " The recipient list is worked out again at that time."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirm && launch(confirm)} disabled={busy !== null}>
              {busy === "send" && <Loader2 className="animate-spin" aria-hidden />}
              {confirm === "now" ? "Send now" : "Schedule"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
