"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FileText, SendHorizonal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { WaBubble } from "@/components/whatsapp/wa-bubble";
import { apiFetch, ApiError } from "@/lib/client/api-fetch";
import { MAX_TEXT_LENGTH } from "@/lib/domain/wa-chat";
import { previewText, templateVarSlots, type CampaignMapping, type WaButton } from "@/lib/domain/wa-templates";

export interface ChatTemplate {
  id: string;
  name: string;
  language: string;
  category: "MARKETING" | "UTILITY";
  headerType: "none" | "text" | "image";
  headerText: string | null;
  headerImageMode: "static" | "dynamic" | null;
  body: string;
  footer: string | null;
  buttons: WaButton[];
  examples: { body: string[]; header?: string; url?: string };
}

/**
 * Message box of a chat. Inside the 24-hour window: free text (Ctrl/⌘ + Enter sends), or a
 * template. Outside it: templates only. Template values may use {{first_name}}, {{program}} …
 */
export function ChatComposer({
  apiPath,
  windowOpen,
  windowNote,
  optedOut,
  templates,
  fields,
}: {
  apiPath: string;
  windowOpen: boolean;
  windowNote: string;
  optedOut: boolean;
  templates: ChatTemplate[];
  fields: Record<string, string>;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"text" | "template">(windowOpen ? "text" : "template");
  const [text, setText] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [values, setValues] = useState<{ body: string[]; header: string; url: string }>({
    body: [],
    header: "",
    url: "",
  });
  const [busy, setBusy] = useState(false);
  const t = templates.find((x) => x.id === templateId) ?? null;
  const slots = t ? templateVarSlots(t) : null;

  async function send(json: Record<string, unknown>, done: () => void) {
    setBusy(true);
    try {
      await apiFetch(apiPath, { json });
      done();
      router.refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not send.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (mode === "text") {
    const tooLong = text.length > MAX_TEXT_LENGTH;
    const submit = () => {
      if (text.trim() && !tooLong && !busy) void send({ kind: "text", text }, () => setText(""));
    };
    return (
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Label htmlFor="chat-text" className="sr-only">
          Message
        </Label>
        <Textarea
          id="chat-text"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder="Write a message…"
          aria-describedby="chat-text-hint"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p id="chat-text-hint" className={tooLong ? "text-destructive text-xs" : "text-muted-foreground text-xs"}>
            {tooLong ? `Too long: ${text.length.toLocaleString("en-IN")} / 4,096` : windowNote} · *bold* _italic_ ·
            Ctrl/⌘ + Enter sends
          </p>
          <div className="flex gap-2">
            {templates.length > 0 && !optedOut && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setMode("template")}>
                <FileText aria-hidden /> Template
              </Button>
            )}
            <Button type="submit" disabled={busy || !text.trim() || tooLong}>
              <SendHorizonal aria-hidden /> Send
            </Button>
          </div>
        </div>
      </form>
    );
  }

  // Template mode
  if (optedOut)
    return (
      <p className="rounded-md border p-3 text-sm">
        This number is on the opt-out list, so templates can&apos;t be sent.{" "}
        {windowOpen ? "" : "You can reply once they write to you again."}
      </p>
    );
  if (templates.length === 0)
    return (
      <p className="rounded-md border p-3 text-sm">
        {windowNote} No template is approved yet — an Admin can make one under WhatsApp → Templates.
      </p>
    );

  const mapping: CampaignMapping = {
    body: values.body.map((v) => ({ source: "text", value: v })),
    header: { source: "text", value: values.header },
    url: { source: "text", value: values.url },
  };
  const ready =
    !!t &&
    !!slots &&
    Array.from({ length: slots.body }, (_, i) => values.body[i]?.trim()).every(Boolean) &&
    (!slots.header || !!values.header.trim()) &&
    (!slots.url || !!values.url.trim());
  const preview = t ? previewText(t, mapping, fields) : null;

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!t || !slots || !ready) return;
        void send(
          {
            kind: "template",
            templateId: t.id,
            body: values.body.slice(0, slots.body),
            ...(slots.header ? { header: values.header } : {}),
            ...(slots.url ? { url: values.url } : {}),
          },
          () => {
            setTemplateId("");
            setValues({ body: [], header: "", url: "" });
            if (windowOpen) setMode("text");
          },
        );
      }}
    >
      <p className="text-muted-foreground text-sm">{windowNote}</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="chat-template">Template</Label>
            <NativeSelect
              id="chat-template"
              value={templateId}
              onChange={(e) => {
                setTemplateId(e.target.value);
                setValues({ body: [], header: "", url: "" });
              }}
            >
              <option value="">Choose an approved template…</option>
              {templates.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} ({x.language}) · {x.category === "MARKETING" ? "Marketing" : "Utility"}
                </option>
              ))}
            </NativeSelect>
          </div>
          {t && slots && (
            <>
              {slots.header && (
                <VarInput
                  id="chat-h"
                  label="Header {{1}}"
                  example={t.examples.header}
                  value={values.header}
                  onChange={(v) => setValues((s) => ({ ...s, header: v }))}
                />
              )}
              {Array.from({ length: slots.body }, (_, i) => (
                <VarInput
                  key={i}
                  id={`chat-b${i}`}
                  label={`{{${i + 1}}}`}
                  example={t.examples.body[i]}
                  value={values.body[i] ?? ""}
                  onChange={(v) =>
                    setValues((s) => {
                      const body = [...s.body];
                      body[i] = v;
                      return { ...s, body };
                    })
                  }
                />
              ))}
              {slots.url && (
                <VarInput
                  id="chat-u"
                  label="End of the link"
                  example={t.examples.url}
                  value={values.url}
                  onChange={(v) => setValues((s) => ({ ...s, url: v }))}
                />
              )}
              <p className="text-muted-foreground text-xs">
                Values can use {"{{first_name}}"}, {"{{name}}"}, {"{{program}}"}, {"{{centre}}"}, {"{{class}}"}.
              </p>
            </>
          )}
        </div>
        {t && preview && (
          <WaBubble
            header={preview.header}
            imagePlaceholder={
              t.headerType === "image"
                ? t.headerImageMode === "dynamic"
                  ? "Personalised picture for this person"
                  : "Picture"
                : undefined
            }
            body={preview.body}
            footer={preview.footer}
            buttons={t.buttons}
          />
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {windowOpen && (
          <Button type="button" variant="ghost" onClick={() => setMode("text")}>
            Write a message instead
          </Button>
        )}
        <Button type="submit" disabled={busy || !ready}>
          <SendHorizonal aria-hidden /> Send template
        </Button>
      </div>
    </form>
  );
}

function VarInput({
  id,
  label,
  example,
  value,
  onChange,
}: {
  id: string;
  label: string;
  example?: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        maxLength={1000}
        onChange={(e) => onChange(e.target.value)}
        placeholder={example ? `e.g. ${example}` : undefined}
        required
      />
    </div>
  );
}
