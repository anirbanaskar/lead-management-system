import { describe, expect, it } from "vitest";
import { isTransientConnectError } from "@/lib/db/pool";

const err = (message: string, code?: string) => Object.assign(new Error(message), { code });

describe("isTransientConnectError (Neon cold start retry)", () => {
  it("retries network and connect-timeout failures", () => {
    expect(isTransientConnectError(err("connect ECONNREFUSED", "ECONNREFUSED"))).toBe(true);
    expect(isTransientConnectError(err("timeout exceeded when trying to connect"))).toBe(true);
    expect(isTransientConnectError(err("Connection terminated unexpectedly"))).toBe(true);
    expect(isTransientConnectError(err("the database system is starting up", "57P03"))).toBe(true);
  });
  it("does not retry SQL errors", () => {
    expect(isTransientConnectError(err("duplicate key value", "23505"))).toBe(false);
    expect(isTransientConnectError(err("syntax error", "42601"))).toBe(false);
    expect(isTransientConnectError("nope")).toBe(false);
  });
});
