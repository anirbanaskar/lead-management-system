import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { applyMapping, autoDetectMapping, matchOption, parseMarks, textOf } from "@/lib/domain/lead-fields";
import { googleRecord } from "@/lib/integrations/google-ads/payload";
import { csvCell, detectDelimiter, parseCsv, toCsv } from "@/lib/import/csv";
import { fieldDataToRecord, verifyMetaSignature } from "@/lib/integrations/meta/webhook-utils";

const keys = (...k: string[]) => k.map((key) => ({ key }));

describe("autoDetectMapping", () => {
  it("maps common spreadsheet headers", () => {
    const m = autoDetectMapping(
      keys("Student Name", "Mobile No.", "E-mail", "Class", "Course", "Branch", "Father's Name", "Notes"),
    );
    expect(m).toEqual({
      "Student Name": "fullName",
      "Mobile No.": "phone",
      "E-mail": "email",
      Class: "class",
      Course: "program",
      Branch: "centre",
      "Father's Name": "parentName",
      Notes: "remarks",
    });
  });

  it("maps Meta and Google field keys", () => {
    expect(autoDetectMapping(keys("full_name", "phone_number", "email", "city"))).toEqual({
      full_name: "fullName",
      phone_number: "phone",
      email: "email",
      city: "city",
    });
    expect(autoDetectMapping(keys("FULL_NAME", "PHONE_NUMBER", "REGION", "POSTAL_CODE"))).toMatchObject({
      FULL_NAME: "fullName",
      PHONE_NUMBER: "phone",
      REGION: "state",
      POSTAL_CODE: "custom",
    });
  });

  it("understands question-style labels and parent phone", () => {
    const m = autoDetectMapping([
      { key: "q1", label: "Which class are you studying in?" },
      { key: "q2", label: "Parent's mobile number" },
      { key: "q3", label: "Preferred centre" },
    ]);
    expect(m).toEqual({ q1: "class", q2: "parentPhone", q3: "centre" });
  });

  it("uses each target once and keeps the rest as extra fields", () => {
    const m = autoDetectMapping(keys("Phone", "Mobile", "Whatsapp"));
    expect(Object.values(m).filter((t) => t === "phone")).toHaveLength(1);
    expect(m.Mobile).toBe("custom");
  });

  it("prefers the remembered mapping", () => {
    const m = autoDetectMapping(keys("Contact", "Phone"), { contact: "altPhone" });
    expect(m).toEqual({ Contact: "altPhone", Phone: "phone" });
  });
});

describe("applyMapping", () => {
  it("joins first/last name, keeps unmapped as custom, ignores blanks", () => {
    const r = applyMapping(
      { First: "Asha", Last: "Rao", Phone: " 98765 43210 ", Hobby: "chess", Empty: "", Drop: "x" },
      { First: "firstName", Last: "lastName", Phone: "phone", Drop: "" },
    );
    expect(r.values).toMatchObject({ fullName: "Asha Rao", phone: "98765 43210" });
    expect(r.custom).toEqual({ Hobby: "chess" });
  });

  it("textOf flattens arrays and dates", () => {
    expect(textOf(["a", "b"])).toBe("a, b");
    expect(textOf(new Date("2026-05-01T00:00:00Z"))).toBe("2026-05-01");
    expect(textOf(null)).toBe("");
  });
});

describe("matchOption", () => {
  const classes = [
    { id: "c9", name: "Class 9" },
    { id: "c10", name: "Class 10" },
    { id: "c12", name: "Class 12" },
    { id: "drop", name: "12th Pass / Dropper" },
  ];
  const programs = [
    { id: "jee", name: "JEE (Main + Advanced)" },
    { id: "jeem", name: "JEE Main" },
    { id: "neet", name: "NEET" },
  ];

  it("matches exact names in any spelling", () => {
    expect(matchOption("class_10", classes)).toBe("c10");
    expect(matchOption("CLASS 9", classes)).toBe("c9");
    expect(matchOption("neet", programs)).toBe("neet");
    expect(matchOption("JEE-Main", programs)).toBe("jeem");
  });

  it("matches by class number when it is unambiguous", () => {
    expect(matchOption("10th", classes)).toBe("c10");
    expect(matchOption("9", classes)).toBe("c9");
    // "12" could be Class 12 or 12th Pass → flagged, not guessed
    expect(matchOption("12th", classes)).toBeNull();
  });

  it("refuses ambiguous prefixes", () => {
    expect(matchOption("JEE", programs)).toBeNull();
  });

  it("matches a distinctive word inside one option", () => {
    const centres = [
      { id: "n", name: "Demo Centre — North" },
      { id: "s", name: "Demo Centre — South" },
    ];
    expect(matchOption("north", centres)).toBe("n");
    expect(matchOption("Demo", centres)).toBeNull();
  });

  it("uses the value mapping first, including 'leave blank'", () => {
    expect(matchOption("12th", classes, { "12th": "c12" })).toBe("c12");
    expect(matchOption("Other", programs, { other: "" })).toBeNull();
  });
});

describe("parseMarks", () => {
  it("parses percentages", () => {
    expect(parseMarks("86.456%")).toBe(86.46);
    expect(parseMarks("120")).toBeNull();
    expect(parseMarks("abc")).toBeNull();
  });
});

describe("csv", () => {
  it("parses quotes, escaped quotes, CRLF and BOM", () => {
    const rows = parseCsv('﻿Name,Note\r\n"Rao, Asha","said ""hi"""\r\nRavi,\n');
    expect(rows).toEqual([
      ["Name", "Note"],
      ["Rao, Asha", 'said "hi"'],
      ["Ravi", ""],
    ]);
  });

  it("detects semicolon and tab delimiters", () => {
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";");
    expect(detectDelimiter("a\tb\n")).toBe("\t");
    expect(parseCsv("a;b\n1;2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("neutralises spreadsheet formulas in exports but keeps phone numbers", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("+919876543210")).toBe("+919876543210");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(toCsv([["x"]])).toBe("﻿x\r\n");
  });
});

describe("meta webhook", () => {
  it("verifies X-Hub-Signature-256", () => {
    const body = '{"object":"page"}';
    const sig = "sha256=" + createHmac("sha256", "s3cret").update(body).digest("hex");
    expect(verifyMetaSignature(body, sig, "s3cret")).toBe(true);
    expect(verifyMetaSignature(body + " ", sig, "s3cret")).toBe(false);
    expect(verifyMetaSignature(body, sig, "other")).toBe(false);
    expect(verifyMetaSignature(body, null, "s3cret")).toBe(false);
    expect(verifyMetaSignature(body, "sha256=zz", "s3cret")).toBe(false);
  });

  it("flattens field_data", () => {
    expect(
      fieldDataToRecord([
        { name: "full_name", values: ["Asha"] },
        { name: "interests", values: ["NEET", "JEE"] },
      ]),
    ).toEqual({ full_name: "Asha", interests: "NEET, JEE" });
  });
});

describe("google lead payload", () => {
  it("keys columns by column_id, falling back to the name", () => {
    expect(
      googleRecord({
        user_column_data: [
          { column_id: "FULL_NAME", column_name: "Full Name", string_value: "Asha" },
          { column_id: null, column_name: "Which class?", string_value: "10" },
        ],
      }),
    ).toEqual({ FULL_NAME: "Asha", "Which class?": "10" });
  });
});
