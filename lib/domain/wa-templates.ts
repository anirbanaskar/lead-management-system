/**
 * WhatsApp template rules and payloads (pure, unit-tested).
 * Meta's limits: body ≤ 1024 chars with numbered variables {{1}}…{{n}}, header text ≤ 60 chars with
 * at most one variable, footer ≤ 60 chars without variables, ≤ 10 buttons (button text ≤ 25), a URL
 * button may end with one variable, at most 2 URL buttons and 1 phone button.
 */

export type WaButton =
  | { type: "QUICK_REPLY"; text: string }
  | { type: "URL"; text: string; url: string }
  | { type: "PHONE_NUMBER"; text: string; phone: string };

export interface TemplateDraft {
  name: string;
  language: string;
  category: "MARKETING" | "UTILITY";
  headerType: "none" | "text" | "image";
  headerText?: string | null;
  body: string;
  footer?: string | null;
  buttons: WaButton[];
  /** Sample values Meta's reviewers see: one per body variable, header / URL variable if any. */
  examples: { body: string[]; header?: string; url?: string };
}

const VAR = /\{\{\s*(\d+)\s*\}\}/g;

/** Distinct variable numbers in order of first use. */
export function varNumbers(text: string | null | undefined): number[] {
  const seen: number[] = [];
  for (const m of (text ?? "").matchAll(VAR)) {
    const n = Number(m[1]);
    if (!seen.includes(n)) seen.push(n);
  }
  return seen;
}

/** "Hello {{1}}" + ["Asha"] → "Hello Asha". */
export function fillNumbered(text: string, values: string[]): string {
  return text.replace(VAR, (_, n: string) => values[Number(n) - 1] ?? `{{${n}}}`);
}

/** Named placeholders used in designs and fixed text: "Hi {{name}}" + { name: "Asha" }. */
export function fillNamed(text: string, fields: Record<string, string>): string {
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (whole, key: string) => {
    const k = key.trim();
    const hit =
      fields[k] ??
      fields[k.toLowerCase()] ??
      Object.entries(fields).find(([f]) => f.toLowerCase() === k.toLowerCase())?.[1];
    return hit ?? "";
  });
}

/** "Diwali offer — NEET 2027" → "diwali_offer_neet_2027". */
export function suggestTemplateName(title: string): string {
  return title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

export interface TemplateCheck {
  errors: Record<string, string>;
  warnings: string[];
}

export function validateTemplate(d: TemplateDraft): TemplateCheck {
  const errors: Record<string, string> = {};
  const warnings: string[] = [];

  if (!/^[a-z0-9_]{1,512}$/.test(d.name)) errors.name = "Use lowercase letters, numbers and underscores only.";
  if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(d.language)) errors.language = "Pick a language.";

  const body = d.body ?? "";
  if (!body.trim()) errors.body = "Write the message.";
  else if (body.length > 1024) errors.body = `The message is ${body.length} characters; the limit is 1,024.`;
  const nums = varNumbers(body);
  const sorted = [...nums].sort((a, b) => a - b);
  if (sorted.some((n, i) => n !== i + 1)) {
    errors.body = "Number the variables {{1}}, {{2}}, {{3}} … without gaps.";
  } else if (/^\s*\{\{\s*\d+\s*\}\}/.test(body) || /\{\{\s*\d+\s*\}\}\s*[.!?]?\s*$/.test(body)) {
    errors.body = "Meta rejects a message that starts or ends with a variable. Add some words before / after it.";
  } else if (/\}\}\s*\{\{/.test(body)) {
    errors.body = "Put words between two variables (e.g. “{{1}} from {{2}}”).";
  }
  if (nums.length > 0 && body.replace(VAR, "").trim().split(/\s+/).length < nums.length * 3) {
    warnings.push("Meta often rejects messages with many variables and few words. Add more fixed text.");
  }
  if (
    (d.examples.body ?? []).length < nums.length ||
    (d.examples.body ?? []).slice(0, nums.length).some((v) => !v?.trim())
  ) {
    errors.examples = "Give an example value for every variable — Meta's reviewers need them.";
  }

  if (d.headerType === "text") {
    const h = d.headerText ?? "";
    const hv = varNumbers(h);
    if (!h.trim()) errors.headerText = "Write the header, or choose no header.";
    else if (h.length > 60) errors.headerText = "The header can be at most 60 characters.";
    else if (hv.length > 1 || (hv.length === 1 && hv[0] !== 1))
      errors.headerText = "The header can have one variable, {{1}}.";
    else if (hv.length === 1 && !d.examples.header?.trim())
      errors.examples = "Give an example value for the header variable.";
  }

  if (d.footer) {
    if (d.footer.length > 60) errors.footer = "The footer can be at most 60 characters.";
    else if (varNumbers(d.footer).length) errors.footer = "The footer can't have variables.";
  }

  const b = d.buttons ?? [];
  if (b.length > 10) errors.buttons = "At most 10 buttons.";
  if (b.filter((x) => x.type === "URL").length > 2) errors.buttons = "At most 2 website buttons.";
  if (b.filter((x) => x.type === "PHONE_NUMBER").length > 1) errors.buttons = "At most 1 call button.";
  for (const x of b) {
    if (!x.text.trim() || x.text.length > 25) errors.buttons = "Button text must be 1–25 characters.";
    if (x.type === "URL") {
      const v = varNumbers(x.url);
      if (!/^https?:\/\/[^\s]+$/.test(x.url.replace(VAR, "x")))
        errors.buttons = "Website buttons need a full link (https://…).";
      else if (v.length > 1 || (v.length === 1 && !/\{\{\s*1\s*\}\}$/.test(x.url)))
        errors.buttons = "A website link can have one variable, {{1}}, at the very end.";
      else if (v.length === 1 && !d.examples.url?.trim()) errors.examples = "Give an example for the link's variable.";
    }
    if (x.type === "PHONE_NUMBER" && !/^\+\d{8,15}$/.test(x.phone))
      errors.buttons = "Call buttons need a number like +919876543210.";
  }
  if (new Set(b.map((x) => x.text.trim().toLowerCase())).size !== b.length)
    errors.buttons = "Each button needs different text.";
  if (d.category === "MARKETING" && !b.some((x) => x.type === "QUICK_REPLY" && /stop/i.test(x.text))) {
    warnings.push(
      "Add a “Stop promotions” quick reply so people can opt out in one tap (it keeps your quality rating up).",
    );
  }
  return { errors, warnings };
}

/** The `components` Meta expects when a template is submitted for approval. */
export function toMetaComponents(d: TemplateDraft, headerHandle?: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  if (d.headerType === "text" && d.headerText) {
    out.push({
      type: "HEADER",
      format: "TEXT",
      text: d.headerText,
      ...(varNumbers(d.headerText).length ? { example: { header_text: [d.examples.header ?? ""] } } : {}),
    });
  } else if (d.headerType === "image") {
    out.push({ type: "HEADER", format: "IMAGE", example: { header_handle: [headerHandle ?? ""] } });
  }
  const n = varNumbers(d.body).length;
  out.push({
    type: "BODY",
    text: d.body,
    ...(n ? { example: { body_text: [d.examples.body.slice(0, n)] } } : {}),
  });
  if (d.footer?.trim()) out.push({ type: "FOOTER", text: d.footer.trim() });
  if (d.buttons.length) {
    out.push({
      type: "BUTTONS",
      buttons: d.buttons.map((x) =>
        x.type === "URL"
          ? {
              type: "URL",
              text: x.text,
              url: x.url,
              ...(varNumbers(x.url).length ? { example: [x.url.replace(VAR, d.examples.url ?? "")] } : {}),
            }
          : x.type === "PHONE_NUMBER"
            ? { type: "PHONE_NUMBER", text: x.text, phone_number: x.phone }
            : { type: "QUICK_REPLY", text: x.text },
      ),
    });
  }
  return out;
}

/** Meta's components (from a sync) → our draft fields. Unknown parts are ignored. */
export function fromMetaComponents(
  components: { type?: string; format?: string; text?: string; buttons?: unknown[] }[],
) {
  const header = components.find((c) => c.type === "HEADER");
  const body = components.find((c) => c.type === "BODY");
  const footer = components.find((c) => c.type === "FOOTER");
  const buttons = (components.find((c) => c.type === "BUTTONS")?.buttons ?? []) as {
    type?: string;
    text?: string;
    url?: string;
    phone_number?: string;
  }[];
  return {
    headerType: (header?.format === "IMAGE" ? "image" : header?.format === "TEXT" ? "text" : "none") as
      "none" | "text" | "image",
    headerText: header?.format === "TEXT" ? (header.text ?? null) : null,
    /** Video / document headers can't be sent from the CRM. */
    unsupportedHeader: Boolean(header && header.format !== "IMAGE" && header.format !== "TEXT"),
    body: body?.text ?? "",
    footer: footer?.text ?? null,
    buttons: buttons
      .map((b): WaButton | null =>
        b.type === "URL"
          ? { type: "URL", text: b.text ?? "", url: b.url ?? "" }
          : b.type === "PHONE_NUMBER"
            ? { type: "PHONE_NUMBER", text: b.text ?? "", phone: b.phone_number ?? "" }
            : b.type === "QUICK_REPLY"
              ? { type: "QUICK_REPLY", text: b.text ?? "" }
              : null,
      )
      .filter((b): b is WaButton => b !== null),
  };
}

// ---------------------------------------------------------------------------
// Campaign variables
// ---------------------------------------------------------------------------

/** Where a variable's value comes from: a recipient field (name, a column, a lead field) or fixed text. */
export interface VarSource {
  source: "field" | "text";
  value: string;
  /** Used when the field is empty for a recipient (Meta refuses empty values). */
  fallback?: string;
}

export interface CampaignMapping {
  body: VarSource[];
  header?: VarSource;
  url?: VarSource;
}

/** A recipient's value for one variable. Never empty: falls back, then to a dash. */
export function resolveVar(src: VarSource | undefined, fields: Record<string, string>): string {
  if (!src) return "-";
  const raw = src.source === "text" ? fillNamed(src.value, fields) : fillNamed(`{{${src.value}}}`, fields);
  const v = raw.replace(/\s+/g, " ").trim();
  // Meta rejects newlines / tabs and more than 4 consecutive spaces in parameters.
  return (v || src.fallback?.trim() || "-").slice(0, 1000);
}

/** Variables a template needs, so the composer can ask for each. */
export function templateVarSlots(t: {
  body: string;
  headerType: string;
  headerText?: string | null;
  buttons: WaButton[];
}) {
  return {
    body: varNumbers(t.body).length,
    header: t.headerType === "text" && varNumbers(t.headerText).length > 0,
    url: t.buttons.some((b) => b.type === "URL" && varNumbers(b.url).length > 0),
  };
}

export function mappingComplete(slots: ReturnType<typeof templateVarSlots>, m: CampaignMapping): string | null {
  const ok = (s?: VarSource) => !!s && !!s.value.trim();
  if (m.body.length < slots.body || m.body.slice(0, slots.body).some((s) => !ok(s)))
    return "Choose what goes into every {{n}} of the message.";
  if (slots.header && !ok(m.header)) return "Choose what goes into the header.";
  if (slots.url && !ok(m.url)) return "Choose what goes at the end of the link.";
  return null;
}

/** The `template` object of a send request for one recipient. */
export function buildSendTemplate(
  t: {
    name: string;
    language: string;
    headerType: string;
    headerText?: string | null;
    body: string;
    buttons: WaButton[];
  },
  m: CampaignMapping,
  fields: Record<string, string>,
  imageLink: string | null,
): Record<string, unknown> {
  const slots = templateVarSlots(t);
  const components: Record<string, unknown>[] = [];
  if (t.headerType === "image" && imageLink) {
    components.push({ type: "header", parameters: [{ type: "image", image: { link: imageLink } }] });
  } else if (slots.header) {
    components.push({ type: "header", parameters: [{ type: "text", text: resolveVar(m.header, fields) }] });
  }
  if (slots.body) {
    components.push({
      type: "body",
      parameters: m.body.slice(0, slots.body).map((s) => ({ type: "text", text: resolveVar(s, fields) })),
    });
  }
  const urlIndex = t.buttons.findIndex((b) => b.type === "URL" && varNumbers(b.url).length > 0);
  if (urlIndex >= 0) {
    components.push({
      type: "button",
      sub_type: "url",
      index: String(urlIndex),
      // Appended to the button's link as-is by Meta, so it must be URL-safe ("NEET 2027" → "NEET%202027").
      parameters: [{ type: "text", text: encodeURIComponent(resolveVar(m.url, fields)) }],
    });
  }
  return { name: t.name, language: { code: t.language }, components };
}

/** What the recipient will read (for previews). */
export function previewText(
  t: { headerType: string; headerText?: string | null; body: string; footer?: string | null },
  m: CampaignMapping,
  fields: Record<string, string>,
) {
  const n = varNumbers(t.body).length;
  return {
    header: t.headerType === "text" && t.headerText ? fillNumbered(t.headerText, [resolveVar(m.header, fields)]) : null,
    body: fillNumbered(
      t.body,
      m.body.slice(0, n).map((s) => resolveVar(s, fields)),
    ),
    footer: t.footer ?? null,
  };
}

// ---------------------------------------------------------------------------
// Design layers (personalised images)
// ---------------------------------------------------------------------------

export interface DesignLayer {
  id: string;
  /** May contain {{name}}, {{Course}} … */
  text: string;
  /** Position and box width as % of the image. */
  x: number;
  y: number;
  w: number;
  /** Font size in px at the base image's real width. */
  size: number;
  color: string;
  weight: 400 | 700;
  align: "left" | "center" | "right";
}

export function sanitizeLayers(layers: unknown): DesignLayer[] {
  if (!Array.isArray(layers)) return [];
  const clamp = (v: unknown, lo: number, hi: number, d: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  return layers.slice(0, 12).map((raw, i) => {
    const l = (raw ?? {}) as Record<string, unknown>;
    return {
      id: typeof l.id === "string" && l.id ? l.id.slice(0, 40) : `layer${i + 1}`,
      text: String(l.text ?? "").slice(0, 300),
      x: clamp(l.x, 0, 100, 10),
      y: clamp(l.y, 0, 100, 10),
      w: clamp(l.w, 5, 100, 80),
      size: clamp(l.size, 8, 400, 48),
      color: typeof l.color === "string" && /^#[0-9a-fA-F]{6}$/.test(l.color) ? l.color : "#ffffff",
      weight: l.weight === 400 ? 400 : 700,
      align: l.align === "left" || l.align === "right" ? l.align : "center",
    };
  });
}
