import { describe, expect, it, vi } from "vitest";
import {
  chatPath,
  chatSendErrorText,
  cleanChatText,
  mediaLabel,
  phoneFromChatParam,
  replyWindow,
  windowLeft,
} from "@/lib/domain/wa-chat";

vi.mock("server-only", () => ({}));

describe("24-hour reply window", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  it("is open for 24 hours after the person's last message", () => {
    expect(replyWindow(null, now)).toEqual({ open: false, closesAt: null });
    const w = replyWindow(new Date(now - 23 * 3_600_000), now);
    expect(w.open).toBe(true);
    expect(windowLeft(w.closesAt!, now)).toBe("1h 0m left");
    expect(replyWindow(new Date(now - 24 * 3_600_000), now).open).toBe(false);
    expect(windowLeft(new Date(now + 5 * 60_000), now)).toBe("5m left");
  });
});

describe("chat addresses and text", () => {
  it("round-trips numbers through chat URLs and rejects anything else", () => {
    expect(chatPath("+919876543210")).toBe("/whatsapp/chats/919876543210");
    expect(phoneFromChatParam("919876543210")).toBe("+919876543210");
    expect(phoneFromChatParam("%2B919876543210")).toBe("+919876543210");
    for (const bad of ["abc", "0919876543210", "12345", "9".repeat(16), "91987654321x"])
      expect(phoneFromChatParam(bad)).toBeNull();
  });

  it("trims text, normalises line ends and enforces WhatsApp's length", () => {
    expect(cleanChatText("  Hi\r\nthere \n")).toBe("Hi\nthere");
    expect(cleanChatText("   ")).toBeNull();
    expect(cleanChatText("x".repeat(4096))).toHaveLength(4096);
    expect(cleanChatText("x".repeat(4097))).toBeNull();
  });

  it("explains Meta's refusals in plain words", () => {
    expect(chatSendErrorText(131047, "x")).toMatch(/24 hours/);
    expect(chatSendErrorText(190, "x")).toMatch(/token/);
    expect(chatSendErrorText(999, "Meta said no")).toBe("Meta said no");
  });

  it("names received files", () => {
    expect(mediaLabel("image", "image/jpeg")).toBe("Picture");
    expect(mediaLabel("audio", "audio/ogg; codecs=opus")).toBe("Voice note");
    expect(mediaLabel("document", "application/pdf")).toBe("Document");
    expect(mediaLabel("sticker", "image/webp")).toBe("Sticker");
  });
});

describe("chat picture links", async () => {
  process.env.APP_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
  process.env.APP_URL ??= "https://crm.example.in";
  process.env.CRON_SECRET ??= "x".repeat(32);
  process.env.DATABASE_URL ??= "postgres://u:p@localhost/db";
  const { chatMediaUrl, mediaUrl, readMediaToken, verifyMediaToken } = await import("@/lib/whatsapp/images");
  const id = "6b1f0c1e-1111-4222-8333-444455556666";

  const project = "0a1b2c3d-1111-4222-8333-999988887777";

  it("tells campaign and chat tokens apart, and carries the project", () => {
    const chat = chatMediaUrl(id, project).split("/").pop()!;
    const camp = mediaUrl(id, project).split("/").pop()!;
    expect(readMediaToken(chat)).toEqual({ kind: "chat", id, projectId: project });
    expect(readMediaToken(camp)).toEqual({ kind: "campaign", id, projectId: project });
    // Links made before projects existed have none (they belong to the first project).
    expect(readMediaToken(mediaUrl(id, null).split("/").pop()!)).toEqual({ kind: "campaign", id, projectId: null });
    expect(verifyMediaToken(chat)).toBeNull();
    expect(readMediaToken(chat, Date.now() + 8 * 86_400_000)).toBeNull();
  });
});
