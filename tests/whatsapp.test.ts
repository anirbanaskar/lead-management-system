import { describe, expect, it } from "vitest";
import {
  buildSegmentMembers,
  changeKind,
  detectNameColumn,
  detectPhoneColumn,
  optIntent,
  parseMessagesChange,
  waIdToE164,
  webhookChanges,
} from "@/lib/domain/whatsapp";

describe("opt-out words", () => {
  it("recognises whole-message opt-outs in any case, with punctuation", () => {
    for (const t of ["STOP", "stop", " Stop. ", "Stop promotions", "UNSUBSCRIBE!", "बंद करो", "বন্ধ"]) {
      expect(optIntent(t), t).toBe("out");
    }
  });
  it("recognises opt-ins", () => {
    expect(optIntent("START")).toBe("in");
    expect(optIntent("subscribe")).toBe("in");
  });
  it("ignores opt-out words inside a normal message", () => {
    for (const t of [
      "please don't stop calling",
      "When does the batch start?",
      "stop by the centre tomorrow",
      "",
      null,
    ]) {
      expect(optIntent(t), String(t)).toBeNull();
    }
  });
});

describe("segment upload", () => {
  it("finds the phone and name columns by header", () => {
    expect(detectPhoneColumn(["Student", "WhatsApp No.", "City"])).toBe("WhatsApp No.");
    expect(detectPhoneColumn(["Name", "Mobile Number"])).toBe("Mobile Number");
    expect(detectNameColumn(["Mobile", "Student Name", "City"], "Mobile")).toBe("Student Name");
  });

  it("falls back to the column whose values are phone numbers", () => {
    const rows: Record<string, string>[] = [
      { A: "Asha", B: "98765 43210" },
      { A: "Ravi", B: "+91 91234 56789" },
      { A: "Meera", B: "09812345678" },
    ];
    expect(detectPhoneColumn(["A", "B"], rows)).toBe("B");
    expect(detectPhoneColumn(["A"], [{ A: "x" }])).toBeNull();
  });

  it("normalises, de-duplicates and reports invalid rows", () => {
    const rows: Record<string, string>[] = [
      { Mobile: "98765 43210", Name: "Asha", Centre: "North" },
      { Mobile: "+919876543210", Name: "Asha again" }, // same number
      { Mobile: "12345", Name: "Short" },
      { Mobile: "", Name: "Blank" },
      { Mobile: "091234 56789", Name: "Ravi" },
    ];
    const r = buildSegmentMembers(rows, [2, 3, 4, 5, 6], "Mobile", "Name");
    expect(r.members.map((m) => [m.phone, m.name, m.rowNumber])).toEqual([
      ["+919876543210", "Asha", 2],
      ["+919123456789", "Ravi", 6],
    ]);
    expect(r.members[0].data.Centre).toBe("North");
    expect(r.duplicates).toBe(1);
    expect(r.invalid.map((i) => i.row)).toEqual([4, 5]);
  });
});

describe("webhook parsing", () => {
  const body = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "919000000000", phone_number_id: "PN1" },
              contacts: [{ wa_id: "919876543210", profile: { name: "Asha" } }],
              messages: [
                {
                  id: "wamid.IN1",
                  from: "919876543210",
                  timestamp: "1796600000",
                  type: "button",
                  button: { text: "Stop promotions", payload: "STOP" },
                  context: { id: "wamid.OUT1" },
                },
                {
                  id: "wamid.IN2",
                  from: "919876543210",
                  timestamp: "1796600100",
                  type: "text",
                  text: { body: "Fees?" },
                },
              ],
              statuses: [
                {
                  id: "wamid.OUT2",
                  status: "failed",
                  timestamp: "1796600200",
                  recipient_id: "919111111111",
                  errors: [
                    { code: 131026, title: "Message undeliverable", error_data: { details: "Not on WhatsApp" } },
                  ],
                  pricing: { billable: false, category: "marketing" },
                },
              ],
            },
          },
          { field: "message_template_status_update", value: { event: "APPROVED", message_template_id: 1 } },
        ],
      },
    ],
  };

  it("flattens changes and ignores other objects", () => {
    const c = webhookChanges(body);
    expect(c.map((x) => [x.field, x.wabaId])).toEqual([
      ["messages", "WABA1"],
      ["message_template_status_update", "WABA1"],
    ]);
    expect(webhookChanges({ object: "page", entry: [] })).toEqual([]);
    expect(webhookChanges(null)).toEqual([]);
    expect(changeKind("message_template_status_update")).toBe("template");
    expect(changeKind("phone_number_quality_update")).toBe("quality");
  });

  it("reads replies, button taps and delivery failures", () => {
    const p = parseMessagesChange(webhookChanges(body)[0].value);
    expect(p.phoneNumberId).toBe("PN1");
    expect(p.messages[0]).toMatchObject({
      wamid: "wamid.IN1",
      phone: "+919876543210",
      profileName: "Asha",
      type: "button",
      body: "Stop promotions",
      payload: "STOP",
      contextWamid: "wamid.OUT1",
    });
    expect(p.messages[0].receivedAt.toISOString()).toBe(new Date(1796600000 * 1000).toISOString());
    expect(p.messages[1].body).toBe("Fees?");
    expect(p.statuses[0]).toMatchObject({
      wamid: "wamid.OUT2",
      status: "failed",
      phone: "+919111111111",
      errorCode: 131026,
      errorText: "Message undeliverable: Not on WhatsApp",
      billable: false,
    });
    expect(optIntent(p.messages[0].payload)).toBe("out");
  });

  it("converts wa_id to E.164", () => {
    expect(waIdToE164("919876543210")).toBe("+919876543210");
  });
});
