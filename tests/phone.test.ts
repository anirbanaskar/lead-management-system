import { describe, expect, it } from "vitest";
import { formatPhone, looksLikePhone, normalizePhone, phoneSearchDigits, whatsappLink } from "@/lib/domain/phone";

const ok = (input: string) => {
  const r = normalizePhone(input);
  return r.ok ? r.e164 : `ERR:${r.reason}`;
};

describe("normalizePhone (default +91)", () => {
  it.each([
    ["9876543210", "+919876543210"],
    ["98765 43210", "+919876543210"],
    ["98765-43210", "+919876543210"],
    ["09876543210", "+919876543210"],
    ["919876543210", "+919876543210"],
    ["+91 98765 43210", "+919876543210"],
    ["+91-9876543210", "+919876543210"],
    ["0091 9876543210", "+919876543210"],
    ["(+91) 98765 43210", "+919876543210"],
  ])("%s → %s", (input, expected) => {
    expect(ok(input)).toBe(expected);
  });

  it("keeps foreign numbers given with a country code", () => {
    expect(ok("+1 415 555 2671")).toBe("+14155552671");
    expect(ok("+971 50 123 4567")).toBe("+971501234567");
  });

  it("rejects junk", () => {
    expect(normalizePhone("").ok).toBe(false);
    expect(normalizePhone("12345").ok).toBe(false);
    expect(normalizePhone("abcdefghij").ok).toBe(false);
    expect(normalizePhone("98765432").ok).toBe(false); // 8 digits
    expect(normalizePhone("1234567890").ok).toBe(false); // Indian numbers never start with 1
  });
});

describe("phoneSearchDigits", () => {
  it("strips formatting, country code and trunk zero", () => {
    expect(phoneSearchDigits("+91 98765 43210")).toBe("9876543210");
    expect(phoneSearchDigits("098765-43210")).toBe("9876543210");
    expect(phoneSearchDigits("919876543210")).toBe("9876543210");
  });
  it("allows partial digits", () => {
    expect(phoneSearchDigits("43210")).toBe("43210");
    expect(phoneSearchDigits("12")).toBeNull();
  });
});

describe("helpers", () => {
  it("looksLikePhone", () => {
    expect(looksLikePhone("98765 43210")).toBe(true);
    expect(looksLikePhone("+91-987")).toBe(true);
    expect(looksLikePhone("Riya 98")).toBe(false);
    expect(looksLikePhone("ab")).toBe(false);
  });
  it("formats and links", () => {
    expect(formatPhone("+919876543210")).toBe("+91 98765 43210");
    expect(whatsappLink("+919876543210")).toBe("https://wa.me/919876543210");
  });
});
