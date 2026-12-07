import { describe, expect, it, vi } from "vitest";
import { classifySendError, tierLimit } from "@/lib/domain/wa-send";
import {
  buildSendTemplate,
  fillNamed,
  fromMetaComponents,
  mappingComplete,
  previewText,
  resolveVar,
  sanitizeLayers,
  suggestTemplateName,
  templateVarSlots,
  toMetaComponents,
  validateTemplate,
  varNumbers,
  type TemplateDraft,
} from "@/lib/domain/wa-templates";

vi.mock("server-only", () => ({}));

const base: TemplateDraft = {
  name: "neet_test_invite",
  language: "en",
  category: "MARKETING",
  headerType: "none",
  body: "Hi {{1}}, the {{2}} scholarship test is on Sunday. Reply YES to book your seat.",
  buttons: [{ type: "QUICK_REPLY", text: "Stop promotions" }],
  examples: { body: ["Asha", "NEET 2027"] },
};

describe("template rules", () => {
  it("accepts a well-formed template", () => {
    expect(validateTemplate(base)).toEqual({ errors: {}, warnings: [] });
  });

  it("checks names, numbering, start/end variables and examples", () => {
    expect(validateTemplate({ ...base, name: "NEET Invite" }).errors.name).toBeDefined();
    expect(validateTemplate({ ...base, body: "Hi {{1}}, test on {{3}} ok" }).errors.body).toMatch(/without gaps/);
    expect(
      validateTemplate({ ...base, body: "{{1}}, the test is Sunday", examples: { body: ["A"] } }).errors.body,
    ).toMatch(/starts or ends/);
    expect(validateTemplate({ ...base, body: "See you Sunday {{1}}.", examples: { body: ["A"] } }).errors.body).toMatch(
      /starts or ends/,
    );
    expect(
      validateTemplate({ ...base, body: "Dear {{1}}{{2}} welcome to the test", examples: { body: ["A", "B"] } }).errors
        .body,
    ).toMatch(/between two/);
    expect(validateTemplate({ ...base, examples: { body: ["Asha"] } }).errors.examples).toBeDefined();
    expect(validateTemplate({ ...base, body: "x".repeat(1025) }).errors.body).toMatch(/1,024/);
  });

  it("checks header, footer and buttons", () => {
    expect(
      validateTemplate({ ...base, headerType: "text", headerText: "Test on {{1}} and {{2}}" }).errors.headerText,
    ).toBeDefined();
    expect(
      validateTemplate({ ...base, headerType: "text", headerText: "Test on {{1}}", examples: { ...base.examples } })
        .errors.examples,
    ).toBeDefined();
    expect(validateTemplate({ ...base, footer: "Hi {{1}}" }).errors.footer).toBeDefined();
    expect(
      validateTemplate({ ...base, buttons: [{ type: "URL", text: "Apply", url: "https://x.in/{{1}}/apply" }] }).errors
        .buttons,
    ).toMatch(/very end/);
    expect(
      validateTemplate({ ...base, buttons: [{ type: "PHONE_NUMBER", text: "Call", phone: "98765" }] }).errors.buttons,
    ).toBeDefined();
    expect(
      validateTemplate({
        ...base,
        buttons: [
          { type: "QUICK_REPLY", text: "Yes" },
          { type: "QUICK_REPLY", text: "yes" },
        ],
      }).errors.buttons,
    ).toMatch(/different/);
  });

  it("warns about marketing without an opt-out button", () => {
    expect(validateTemplate({ ...base, buttons: [] }).warnings.join()).toMatch(/Stop promotions/);
    expect(validateTemplate({ ...base, category: "UTILITY", buttons: [] }).warnings).toEqual([]);
  });

  it("builds Meta's components for review", () => {
    const c = toMetaComponents(
      {
        ...base,
        headerType: "image",
        footer: "Demo Institute",
        buttons: [...base.buttons, { type: "URL", text: "Apply", url: "https://x.in/apply/{{1}}" }],
        examples: { ...base.examples, url: "neet" },
      },
      "HANDLE",
    );
    expect(c[0]).toEqual({ type: "HEADER", format: "IMAGE", example: { header_handle: ["HANDLE"] } });
    expect(c[1]).toEqual({ type: "BODY", text: base.body, example: { body_text: [["Asha", "NEET 2027"]] } });
    expect(c[2]).toEqual({ type: "FOOTER", text: "Demo Institute" });
    expect((c[3] as { buttons: unknown[] }).buttons[1]).toEqual({
      type: "URL",
      text: "Apply",
      url: "https://x.in/apply/{{1}}",
      example: ["https://x.in/apply/neet"],
    });
  });

  it("reads templates synced from Meta", () => {
    const t = fromMetaComponents([
      { type: "HEADER", format: "IMAGE" },
      { type: "BODY", text: "Hello {{1}}" },
      {
        type: "BUTTONS",
        buttons: [
          { type: "QUICK_REPLY", text: "Stop" },
          { type: "OTP", text: "x" },
        ],
      },
    ]);
    expect(t).toMatchObject({
      headerType: "image",
      body: "Hello {{1}}",
      buttons: [{ type: "QUICK_REPLY", text: "Stop" }],
    });
    expect(fromMetaComponents([{ type: "HEADER", format: "VIDEO" }]).unsupportedHeader).toBe(true);
  });

  it("suggests a Meta-safe name", () => {
    expect(suggestTemplateName("NEET 2027 — Scholarship Test!")).toBe("neet_2027_scholarship_test");
  });
});

describe("campaign variables", () => {
  const fields = { name: "Asha Rao", first_name: "Asha", Course: "NEET", phone: "+91 98765 43210" };

  it("fills from fields, fixed text, and falls back when empty", () => {
    expect(resolveVar({ source: "field", value: "first_name" }, fields)).toBe("Asha");
    expect(resolveVar({ source: "field", value: "course" }, fields)).toBe("NEET"); // case-insensitive column
    expect(resolveVar({ source: "text", value: "{{Course}} batch, 14 Dec" }, fields)).toBe("NEET batch, 14 Dec");
    expect(resolveVar({ source: "field", value: "city", fallback: "your city" }, fields)).toBe("your city");
    expect(resolveVar({ source: "field", value: "city" }, fields)).toBe("-");
    expect(resolveVar({ source: "text", value: "line1\n\tline2" }, {})).toBe("line1 line2");
  });

  it("builds the send payload with an image link, body values and a URL suffix", () => {
    const t = {
      name: "invite",
      language: "en",
      headerType: "image",
      body: base.body,
      buttons: [
        { type: "QUICK_REPLY" as const, text: "Stop" },
        { type: "URL" as const, text: "Apply", url: "https://x.in/{{1}}" },
      ],
    };
    const m = {
      body: [
        { source: "field" as const, value: "first_name" },
        { source: "field" as const, value: "Course" },
      ],
      url: { source: "text" as const, value: "{{Course}} 2027" },
    };
    expect(templateVarSlots(t)).toEqual({ body: 2, header: false, url: true });
    expect(mappingComplete(templateVarSlots(t), m)).toBeNull();
    expect(mappingComplete(templateVarSlots(t), { body: [m.body[0]] })).toMatch(/every/);
    expect(buildSendTemplate(t, m, fields, "https://crm/x.png")).toEqual({
      name: "invite",
      language: { code: "en" },
      components: [
        { type: "header", parameters: [{ type: "image", image: { link: "https://crm/x.png" } }] },
        {
          type: "body",
          parameters: [
            { type: "text", text: "Asha" },
            { type: "text", text: "NEET" },
          ],
        },
        { type: "button", sub_type: "url", index: "1", parameters: [{ type: "text", text: "NEET%202027" }] },
      ],
    });
    expect(previewText({ ...t, footer: null }, m, fields).body).toBe(
      "Hi Asha, the NEET scholarship test is on Sunday. Reply YES to book your seat.",
    );
  });

  it("fills named placeholders and lists numbered ones", () => {
    expect(fillNamed("Hi {{ first_name }}, {{Course}} {{missing}}!", fields)).toBe("Hi Asha, NEET !");
    expect(varNumbers("{{2}} {{1}} {{2}}")).toEqual([2, 1]);
  });

  it("keeps design layers within bounds", () => {
    const [l] = sanitizeLayers([
      { text: "Hi", x: -5, y: 300, w: 0, size: 9999, color: "red", weight: 500, align: "middle" },
    ]);
    expect(l).toMatchObject({ x: 0, y: 100, w: 5, size: 400, color: "#ffffff", weight: 700, align: "center" });
    expect(sanitizeLayers("nope")).toEqual([]);
  });
});

describe("send errors", () => {
  const e = (code: number, status = 400) => ({ status, code, message: "x" });
  it("pauses everything for account problems", () => {
    for (const c of [190, 131031, 131042, 368]) expect(classifySendError(e(c), 1).kind).toBe("pause_all");
  });
  it("retries rate limits and outages, then gives up", () => {
    expect(classifySendError(e(130429), 1)).toMatchObject({ kind: "retry", stopTick: true });
    expect(classifySendError({ status: 503, message: "down" }, 2)).toMatchObject({ kind: "retry", delaySeconds: 60 });
    expect(classifySendError({ status: 0, message: "net" }, 5).kind).toBe("fail");
  });
  it("pauses the campaign for template / variable problems", () => {
    for (const c of [132000, 132001, 132015, 132016]) expect(classifySendError(e(c), 1).kind).toBe("pause_campaign");
  });
  it("fails only the recipient for recipient problems", () => {
    for (const c of [131026, 131049, 131050, 100]) expect(classifySendError(e(c), 1).kind).toBe("fail");
  });
  it("reads Meta's messaging tiers", () => {
    expect(tierLimit("TIER_250")).toBe(250);
    expect(tierLimit("TIER_1K")).toBe(1000);
    expect(tierLimit("TIER_100K")).toBe(100_000);
    expect(tierLimit("TIER_UNLIMITED")).toBeNull();
    expect(tierLimit(null)).toBe(250);
  });
});

describe("pictures", async () => {
  process.env.APP_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
  process.env.APP_URL ??= "https://crm.example.in";
  process.env.CRON_SECRET ??= "x".repeat(32);
  process.env.DATABASE_URL ??= "postgres://u:p@localhost/db";
  const { imageInfo, mediaUrl, verifyMediaToken } = await import("@/lib/whatsapp/images");

  it("reads PNG and JPEG sizes from the bytes", () => {
    const png = Buffer.alloc(33);
    png.writeUInt32BE(0x89504e47, 0);
    png.write("IHDR", 12, "ascii");
    png.writeUInt32BE(1080, 16);
    png.writeUInt32BE(628, 20);
    expect(imageInfo(png)).toEqual({ mime: "image/png", width: 1080, height: 628 });
    const jpg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0, 0,
    ]);
    expect(imageInfo(jpg)).toEqual({ mime: "image/jpeg", width: 800, height: 600 });
    expect(imageInfo(Buffer.from("GIF89a........"))).toBeNull();
  });

  it("signs media links per message and rejects tampering or expiry", () => {
    const id = "6b1f0c1e-1111-4222-8333-444455556666";
    const url = mediaUrl(id, null, Date.now());
    const token = url.split("/").pop()!;
    expect(verifyMediaToken(token)).toBe(id);
    expect(verifyMediaToken(token.replace(/^./, (c) => (c === "a" ? "b" : "a")))).toBeNull();
    expect(verifyMediaToken(token, Date.now() + 8 * 86_400_000)).toBeNull();
    expect(verifyMediaToken("nope")).toBeNull();
  });
});

describe("reports", async () => {
  const { inboundText, skipReasonText, splitPhoneList } = await import("@/lib/domain/wa-reports");

  it("splits pasted numbers without breaking spaced numbers", () => {
    expect(splitPhoneList("+91 98765 43210\n98765-43211, 9876543212;9876543212\t\n  ")).toEqual([
      "+91 98765 43210",
      "98765-43211",
      "9876543212",
    ]);
  });

  it("describes replies and skips in words", () => {
    expect(inboundText("text", "Yes please")).toBe("Yes please");
    expect(inboundText("image", null)).toBe("(sent a picture)");
    expect(inboundText("weird", null)).toBe("(sent a message)");
    expect(skipReasonText("opted_out")).toBe("On the opt-out list");
  });
});
