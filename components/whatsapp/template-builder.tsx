"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { CircleAlert, ImageUp, Loader2, Plus, Send, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { WaBubble } from "@/components/whatsapp/wa-bubble";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import { postFile, type UploadedImage } from "@/lib/client/upload";
import type { WaTemplateRow } from "@/lib/db/queries/wa-campaigns";
import {
  fillNumbered,
  suggestTemplateName,
  validateTemplate,
  varNumbers,
  type WaButton,
} from "@/lib/domain/wa-templates";
import { WA_LANGUAGES } from "@/lib/validation/whatsapp";

type HeaderMode = "none" | "text" | "static" | "dynamic";

export function TemplateBuilder({
  initial,
  designs,
}: {
  initial?: WaTemplateRow;
  designs: { id: string; name: string }[];
}) {
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const [name, setName] = useState(initial?.name ?? "");
  const [nameTouched, setNameTouched] = useState(!!initial);
  const [title, setTitle] = useState("");
  const [language, setLanguage] = useState(initial?.language ?? "en");
  const [category, setCategory] = useState<"MARKETING" | "UTILITY">(initial?.category ?? "MARKETING");
  const [header, setHeader] = useState<HeaderMode>(
    !initial || initial.headerType === "none"
      ? "none"
      : initial.headerType === "text"
        ? "text"
        : initial.headerImageMode === "dynamic"
          ? "dynamic"
          : "static",
  );
  const [headerText, setHeaderText] = useState(initial?.headerText ?? "");
  const [imageId, setImageId] = useState<string | null>(initial?.headerImageId ?? null);
  const [designId, setDesignId] = useState<string | null>(initial?.designId ?? designs[0]?.id ?? null);
  const [text, setText] = useState(initial?.body ?? "");
  const [footer, setFooter] = useState(initial?.footer ?? "");
  const [buttons, setButtons] = useState<WaButton[]>(
    initial?.buttons ?? [{ type: "QUICK_REPLY", text: "Stop promotions" }],
  );
  const [examples, setExamples] = useState<string[]>(initial?.examples.body ?? []);
  const [exHeader, setExHeader] = useState(initial?.examples.header ?? "");
  const [exUrl, setExUrl] = useState(initial?.examples.url ?? "");
  const [busy, setBusy] = useState<null | "upload" | "save" | "submit">(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  // Problems show once someone tries to save or submit, not while the form is still empty.
  const [showErrors, setShowErrors] = useState(false);

  const nums = varNumbers(text);
  const headerHasVar = header === "text" && varNumbers(headerText).length > 0;
  const urlHasVar = buttons.some((b) => b.type === "URL" && varNumbers(b.url).length > 0);

  const draft = {
    name,
    language,
    category,
    headerType: (header === "static" || header === "dynamic" ? "image" : header) as "none" | "text" | "image",
    headerText: header === "text" ? headerText : null,
    headerImageMode: header === "static" ? ("static" as const) : header === "dynamic" ? ("dynamic" as const) : null,
    headerImageId: header === "static" ? imageId : null,
    designId: header === "dynamic" ? designId : null,
    body: text,
    footer: footer || null,
    buttons,
    examples: {
      body: nums.map((_, i) => examples[i] ?? ""),
      ...(headerHasVar ? { header: exHeader } : {}),
      ...(urlHasVar ? { url: exUrl } : {}),
    },
  };
  const check = validateTemplate(draft);
  const errors = { ...check.errors, ...serverErrors };
  if (header === "static" && !imageId) errors.header ??= "Upload the picture.";
  if (header === "dynamic" && !designId)
    errors.header ??= "Choose a personalised design (make one under Picture designs).";

  function insertVar() {
    const n = nums.length + 1;
    const el = body.current;
    const token = `{{${n}}}`;
    if (!el) return setText((t) => t + token);
    const { selectionStart: a, selectionEnd: b } = el;
    setText(text.slice(0, a) + token + text.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + token.length, a + token.length);
    });
  }

  async function upload(f: File) {
    setBusy("upload");
    try {
      const img = await postFile<UploadedImage>("/api/whatsapp/images", { file: f });
      setImageId(img.id);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Upload failed.");
    } finally {
      setBusy(null);
      if (file.current) file.current.value = "";
    }
  }

  async function save(thenSubmit: boolean) {
    setShowErrors(true);
    if (thenSubmit && Object.keys(errors).length > 0) {
      toast.error("Fix the highlighted fields first.");
      return;
    }
    setBusy(thenSubmit ? "submit" : "save");
    setServerErrors({});
    try {
      const res = initial
        ? await apiFetch<{ id: string }>(`/api/whatsapp/templates/${initial.id}`, { method: "PATCH", json: draft })
        : await apiFetch<{ id: string }>("/api/whatsapp/templates", { json: draft });
      if (thenSubmit) {
        const s = await apiFetch<{ status: string }>(`/api/whatsapp/templates/${res.id}/submit`, { json: {} });
        toast.success(
          s.status === "approved"
            ? "Approved by Meta"
            : "Sent to Meta for review. Approval usually takes minutes, sometimes up to a day.",
        );
      } else toast.success("Draft saved");
      if (!initial) router.push(`/whatsapp/templates/${res.id}`);
      else router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        const fe = (err.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors ?? {};
        setServerErrors(Object.fromEntries(Object.entries(fe).map(([k, v]) => [k, v[0]])));
        toast.error(err.message);
      } else toast.error("Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  const setButton = (i: number, b: WaButton) => setButtons((bs) => bs.map((x, j) => (j === i ? b : x)));
  const err = (k: string) => (showErrors && errors[k] ? <p className="text-destructive text-xs">{errors[k]}</p> : null);
  const designName = designs.find((d) => d.id === designId)?.name;

  return (
    <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex flex-col gap-5">
        {initial?.status === "rejected" && (
          <Alert variant="destructive">
            <CircleAlert aria-hidden />
            <AlertTitle>Meta rejected this template</AlertTitle>
            <AlertDescription>
              {initial.rejectionReason ? `Reason: ${initial.rejectionReason.replace(/_/g, " ").toLowerCase()}. ` : ""}
              Fix it and submit again (the name and language stay the same).
            </AlertDescription>
          </Alert>
        )}

        <section className="grid gap-4 2xl:grid-cols-2">
          {!initial && (
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="t-title">What is it for?</Label>
              <Input
                id="t-title"
                placeholder="e.g. NEET 2027 scholarship test invite"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (!nameTouched) setName(suggestTemplateName(e.target.value));
                }}
              />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="t-name">Template name (Meta)</Label>
            <Input
              id="t-name"
              value={name}
              disabled={initial?.status === "rejected"}
              onChange={(e) => {
                setNameTouched(true);
                setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"));
              }}
            />
            {err("name")}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="t-lang">Language</Label>
              <NativeSelect
                id="t-lang"
                value={language}
                disabled={initial?.status === "rejected"}
                onChange={(e) => setLanguage(e.target.value)}
              >
                {WA_LANGUAGES.map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="t-cat">Category</Label>
              <NativeSelect
                id="t-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value as "MARKETING" | "UTILITY")}
              >
                <option value="MARKETING">Marketing</option>
                <option value="UTILITY">Utility</option>
              </NativeSelect>
            </div>
          </div>
          <p className="text-muted-foreground text-xs sm:col-span-2">
            <strong>Marketing</strong>: offers, admissions open, events, reminders to enrol. <strong>Utility</strong>:
            about something the person already started — test hall ticket, fee receipt, class timing change. Meta
            re-checks the category, and Utility is cheaper only when the message really is one.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <Label>Header</Label>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["none", "None"],
                ["text", "Text"],
                ["static", "Picture (same for all)"],
                ["dynamic", "Personalised picture"],
              ] as [HeaderMode, string][]
            ).map(([m, label]) => (
              <Button
                key={m}
                type="button"
                size="sm"
                variant={header === m ? "secondary" : "outline"}
                onClick={() => setHeader(m)}
              >
                {label}
              </Button>
            ))}
          </div>
          {header === "text" && (
            <>
              <Input
                value={headerText}
                maxLength={60}
                placeholder="e.g. Scholarship test on {{1}}"
                onChange={(e) => setHeaderText(e.target.value)}
              />
              {err("headerText")}
            </>
          )}
          {header === "static" && (
            <div className="flex items-center gap-3">
              <input
                ref={file}
                type="file"
                accept="image/png,image/jpeg"
                className="sr-only"
                onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
              />
              <Button type="button" variant="outline" onClick={() => file.current?.click()} disabled={busy !== null}>
                {busy === "upload" ? <Loader2 className="animate-spin" aria-hidden /> : <ImageUp aria-hidden />}
                {imageId ? "Replace picture" : "Upload picture"}
              </Button>
              <span className="text-muted-foreground text-xs">JPEG or PNG, up to 5 MB.</span>
            </div>
          )}
          {header === "dynamic" && (
            <div className="flex flex-col gap-1.5">
              <NativeSelect
                value={designId ?? ""}
                onChange={(e) => setDesignId(e.target.value || null)}
                aria-label="Personalised design"
              >
                <option value="">Choose a design…</option>
                {designs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </NativeSelect>
              <p className="text-muted-foreground text-xs">
                Each recipient gets their own picture. Meta reviews a sample rendered with example values.
              </p>
            </div>
          )}
          {err("header")}
        </section>

        <section className="flex flex-col gap-1.5">
          <div className="flex items-end justify-between">
            <Label htmlFor="t-body">Message</Label>
            <Button type="button" size="sm" variant="ghost" onClick={insertVar}>
              <Plus aria-hidden /> Add variable {`{{${nums.length + 1}}}`}
            </Button>
          </div>
          <Textarea
            id="t-body"
            ref={body}
            rows={7}
            value={text}
            placeholder={
              "Hi {{1}}, admissions for {{2}} at Demo Institute are open. Scholarship test on Sunday — reply YES to book your seat."
            }
            onChange={(e) => setText(e.target.value)}
          />
          <div className="text-muted-foreground flex justify-between text-xs">
            <span>
              *bold* _italic_ ~strike~ work like in WhatsApp. Variables are filled per recipient when you send.
            </span>
            <span className={text.length > 1024 ? "text-destructive" : undefined}>{text.length}/1024</span>
          </div>
          {err("body")}
        </section>

        {(nums.length > 0 || headerHasVar || urlHasVar) && (
          <section className="flex flex-col gap-2 rounded-lg border p-3">
            <Label>Example values (for Meta&apos;s reviewers)</Label>
            {headerHasVar && (
              <div className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-xs">Header {"{{1}}"}</span>
                <Input value={exHeader} onChange={(e) => setExHeader(e.target.value)} placeholder="e.g. 14 December" />
              </div>
            )}
            {nums.map((n, i) => (
              <div key={n} className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-xs">{`{{${n}}}`}</span>
                <Input
                  value={examples[i] ?? ""}
                  placeholder={i === 0 ? "e.g. Asha" : "e.g. NEET 2027"}
                  onChange={(e) => setExamples((ex) => Object.assign([...ex], { [i]: e.target.value }))}
                />
              </div>
            ))}
            {urlHasVar && (
              <div className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-xs">Link end</span>
                <Input value={exUrl} onChange={(e) => setExUrl(e.target.value)} placeholder="e.g. neet-2027" />
              </div>
            )}
            {err("examples")}
          </section>
        )}

        <section className="flex flex-col gap-1.5">
          <Label htmlFor="t-footer">Footer (optional)</Label>
          <Input
            id="t-footer"
            value={footer}
            maxLength={60}
            placeholder="e.g. Demo Institute, Kolkata"
            onChange={(e) => setFooter(e.target.value)}
          />
          {err("footer")}
        </section>

        <section className="flex flex-col gap-2">
          <div className="flex items-end justify-between">
            <Label>Buttons</Label>
            <div className="flex gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={buttons.length >= 10}
                onClick={() => setButtons((b) => [...b, { type: "QUICK_REPLY", text: "" }])}
              >
                + Quick reply
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={buttons.length >= 10}
                onClick={() => setButtons((b) => [...b, { type: "URL", text: "", url: "https://" }])}
              >
                + Website
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={buttons.length >= 10}
                onClick={() => setButtons((b) => [...b, { type: "PHONE_NUMBER", text: "Call us", phone: "+91" }])}
              >
                + Call
              </Button>
            </div>
          </div>
          {buttons.map((b, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
              <span className="text-muted-foreground w-20 text-xs">
                {b.type === "URL" ? "Website" : b.type === "PHONE_NUMBER" ? "Call" : "Quick reply"}
              </span>
              <Input
                className="w-44"
                value={b.text}
                maxLength={25}
                placeholder="Button text"
                onChange={(e) => setButton(i, { ...b, text: e.target.value })}
                aria-label="Button text"
              />
              {b.type === "URL" && (
                <Input
                  className="min-w-48 flex-1"
                  value={b.url}
                  placeholder="https://institute.in/apply/{{1}}"
                  onChange={(e) => setButton(i, { ...b, url: e.target.value })}
                  aria-label="Link"
                />
              )}
              {b.type === "PHONE_NUMBER" && (
                <Input
                  className="w-44"
                  value={b.phone}
                  onChange={(e) => setButton(i, { ...b, phone: e.target.value.replace(/[^\d+]/g, "") })}
                  aria-label="Phone number"
                />
              )}
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Remove button"
                onClick={() => setButtons((bs) => bs.filter((_, j) => j !== i))}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          {err("buttons")}
        </section>

        {check.warnings.length > 0 && (
          <Alert>
            <TriangleAlert aria-hidden />
            <AlertDescription>
              <ul className="list-disc pl-4">
                {check.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => save(false)} disabled={busy !== null || !name}>
            {busy === "save" && <Loader2 className="animate-spin" aria-hidden />} Save draft
          </Button>
          <Button onClick={() => save(true)} disabled={busy !== null}>
            {busy === "submit" ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />} Submit to Meta
            for approval
          </Button>
        </div>
      </div>

      <aside className="flex flex-col gap-2 2xl:sticky 2xl:top-20 2xl:self-start">
        <h3 className="text-sm font-semibold">Preview</h3>
        <WaBubble
          header={header === "text" ? fillNumbered(headerText, [exHeader || "{{1}}"]) : null}
          imageUrl={header === "static" && imageId ? `/api/whatsapp/images/${imageId}` : null}
          imagePlaceholder={
            header === "static"
              ? "Picture"
              : header === "dynamic"
                ? `Personalised: ${designName ?? "choose a design"}`
                : undefined
          }
          body={fillNumbered(
            text,
            nums.map((n, i) => examples[i] || `{{${n}}}`),
          )}
          footer={footer || null}
          buttons={buttons}
        />
      </aside>
    </div>
  );
}
