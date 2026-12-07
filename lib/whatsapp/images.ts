import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas";
import { fillNamed, type DesignLayer } from "@/lib/domain/wa-templates";
import { getEnv } from "@/lib/env";

/** WhatsApp header images: JPEG or PNG, at most 5 MB. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Personalised pictures are rendered at most this wide (well under WhatsApp's 5 MB). */
const MAX_RENDER_WIDTH = 1080;
/** What renderDesign returns. */
export const RENDERED_MIME = "image/jpeg";

/** Type and pixel size from the file's own header (never trust the file name). */
export function imageInfo(buf: Buffer): { mime: "image/png" | "image/jpeg"; width: number; height: number } | null {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString("ascii", 12, 16) === "IHDR") {
    return { mime: "image/png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      // SOF0–SOF15 except DHT (C4), JPG (C8), DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { mime: "image/jpeg", height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Rendering — Skia (@napi-rs/canvas) with real text shaping, so Bengali / Hindi conjuncts such
// as অনন্যা or कृष्णा join correctly. Fonts: Noto Sans for Latin, Devanagari and Bengali; each
// character falls back to the font that has it.
// ---------------------------------------------------------------------------

const FONT_FILES = [
  "noto-sans/files/noto-sans-latin-400-normal.woff",
  "noto-sans/files/noto-sans-latin-700-normal.woff",
  "noto-sans/files/noto-sans-latin-ext-400-normal.woff",
  "noto-sans/files/noto-sans-latin-ext-700-normal.woff",
  "noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff",
  "noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff",
  "noto-sans-bengali/files/noto-sans-bengali-bengali-400-normal.woff",
  "noto-sans-bengali/files/noto-sans-bengali-bengali-700-normal.woff",
];
const FAMILY = `"Noto Sans", "Noto Sans Devanagari", "Noto Sans Bengali", sans-serif`;
let fontsReady = false;

function registerFonts() {
  if (fontsReady) return;
  for (const f of FONT_FILES) {
    const ok = GlobalFonts.registerFromPath(path.join(process.cwd(), "node_modules/@fontsource", f));
    if (!ok) throw new Error(`Could not load font ${f}`);
  }
  fontsReady = true;
}

export interface DesignInput {
  base: { mime: string; bytes: Buffer; width: number; height: number };
  layers: DesignLayer[];
}

type Ctx = ReturnType<ReturnType<typeof createCanvas>["getContext"]>;

/** Greedy word wrap; shrinks the font when a single word is wider than the box. */
function layout(ctx: Ctx, text: string, maxWidth: number, size: number, weight: number) {
  let s = size;
  for (let i = 0; i < 12; i++) {
    ctx.font = `${weight} ${s}px ${FAMILY}`;
    const words = text.split(/\s+/).filter(Boolean);
    const widest = Math.max(...words.map((w) => ctx.measureText(w).width));
    if (widest <= maxWidth || s <= 10) break;
    s = Math.max(10, Math.floor((s * maxWidth) / widest));
  }
  ctx.font = `${weight} ${s}px ${FAMILY}`;
  const lines: string[] = [];
  for (const para of text.split(/\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return { lines, size: s };
}

/** One personalised JPEG: the base picture with each text layer filled in for this recipient. */
export async function renderDesign(design: DesignInput, fields: Record<string, string>): Promise<Buffer> {
  registerFonts();
  const scale = Math.min(1, MAX_RENDER_WIDTH / design.base.width);
  const W = Math.round(design.base.width * scale);
  const H = Math.round(design.base.height * scale);
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff"; // transparent PNGs become white, not black, in the JPEG
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(await loadImage(design.base.bytes), 0, 0, W, H);
  ctx.textBaseline = "top";

  for (const l of design.layers) {
    const text = fillNamed(l.text, fields).trim();
    if (!text) continue;
    const boxX = (l.x / 100) * W;
    const boxW = (l.w / 100) * W;
    const { lines, size } = layout(ctx, text, boxW, l.size * scale, l.weight);
    ctx.fillStyle = l.color;
    ctx.textAlign = l.align;
    const x = l.align === "left" ? boxX : l.align === "right" ? boxX + boxW : boxX + boxW / 2;
    lines.forEach((line, i) => ctx.fillText(line, x, (l.y / 100) * H + i * size * 1.2 + size * 0.1));
  }
  return canvas.encode("jpeg", 88);
}

// ---------------------------------------------------------------------------
// Signed media links (Meta downloads header pictures from us at send time)
// ---------------------------------------------------------------------------

const mediaKey = () =>
  createHmac("sha256", Buffer.from(getEnv().APP_ENCRYPTION_KEY, "base64")).update("wa-media-v1").digest();

function signedMediaUrl(payload: Record<string, unknown>, now: number): string {
  const p = Buffer.from(JSON.stringify({ ...payload, e: Math.floor(now / 1000) + 7 * 86400 })).toString("base64url");
  const sig = createHmac("sha256", mediaKey()).update(p).digest("base64url");
  return `${getEnv().APP_URL}/api/integrations/whatsapp/media/${p}.${sig}.jpg`;
}

/**
 * `/api/integrations/whatsapp/media/<token>` for one campaign message, valid for 7 days. The
 * token names the project too: Meta fetches it without a session.
 */
export const mediaUrl = (messageId: string, projectId: string | null, now = Date.now()) =>
  signedMediaUrl({ m: messageId, ...(projectId ? { p: projectId } : {}) }, now);

/** The same for a template sent from a chat. */
export const chatMediaUrl = (chatMessageId: string, projectId: string | null, now = Date.now()) =>
  signedMediaUrl({ c: chatMessageId, ...(projectId ? { p: projectId } : {}) }, now);

export interface MediaToken {
  kind: "campaign" | "chat";
  id: string;
  /** Null in links made before projects existed (they belong to the first project). */
  projectId: string | null;
}

/** What a valid, unexpired token is for; otherwise null. */
export function readMediaToken(token: string, now = Date.now()): MediaToken | null {
  const m = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)(?:\.(?:png|jpg))?$/.exec(token);
  if (!m) return null;
  const expected = createHmac("sha256", mediaKey()).update(m[1]).digest();
  const given = Buffer.from(m[2], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8")) as {
      m?: unknown;
      c?: unknown;
      p?: unknown;
      e?: unknown;
    };
    if (typeof p.e !== "number" || p.e * 1000 <= now) return null;
    const projectId = typeof p.p === "string" ? p.p : null;
    if (typeof p.m === "string") return { kind: "campaign", id: p.m, projectId };
    if (typeof p.c === "string") return { kind: "chat", id: p.c, projectId };
    return null;
  } catch {
    return null;
  }
}

/** The campaign message id in a valid, unexpired campaign token; otherwise null. */
export function verifyMediaToken(token: string, now = Date.now()): string | null {
  const r = readMediaToken(token, now);
  return r?.kind === "campaign" ? r.id : null;
}
