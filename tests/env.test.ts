import { afterEach, describe, expect, it, vi } from "vitest";

const VALID = {
  APP_URL: "https://crm.example.in/",
  DATABASE_URL: "postgresql://u:p@ep-x-pooler.neon.tech/db?sslmode=require",
  CRON_SECRET: "x".repeat(32),
  APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
};

async function load(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
  return import("@/lib/env");
}

afterEach(() => vi.unstubAllEnvs());

describe("env validation", () => {
  it("accepts a valid config and applies defaults", async () => {
    const { getEnv } = await load(VALID);
    const env = getEnv();
    expect(env.APP_URL).toBe("https://crm.example.in");
    expect(env.DATABASE_SSL).toBe("require");
    expect(env.DATABASE_POOL_MAX).toBe(8);
  });

  it("fails fast listing every missing variable", async () => {
    const { getEnv } = await load({ ...VALID, CRON_SECRET: "", APP_ENCRYPTION_KEY: "short" });
    expect(() => getEnv()).toThrow(/CRON_SECRET[\s\S]*APP_ENCRYPTION_KEY/);
  });

  it("treats blank values (KEY=) as not set", async () => {
    const { getEnv } = await load({ ...VALID, META_APP_ID: "", INBOUND_WEBHOOK_SECRET: "", DATABASE_SSL: " " });
    const env = getEnv();
    expect(env.META_APP_ID).toBeUndefined();
    expect(env.DATABASE_SSL).toBe("require");
  });

  it("requires a complete Meta group once any Meta variable is set", async () => {
    const { getEnv } = await load({ ...VALID, META_APP_ID: "123" });
    expect(() => getEnv()).toThrow(/META_APP_SECRET/);
  });
  it("keeps users signed in for a year of inactivity by default", async () => {
    const { getEnv } = await load(VALID);
    expect(getEnv().SESSION_TTL_DAYS).toBe(365);
  });

  it("requires the complete web-push group once any VAPID variable is set", async () => {
    const { getEnv } = await load({ ...VALID, VAPID_PUBLIC_KEY: "B".repeat(87) });
    expect(() => getEnv()).toThrow(/VAPID_PRIVATE_KEY[\s\S]*VAPID_SUBJECT/);
  });

  it("rejects a VAPID subject that isn't mailto: or https://", async () => {
    const { getEnv } = await load({
      ...VALID,
      VAPID_PUBLIC_KEY: "B".repeat(87),
      VAPID_PRIVATE_KEY: "p".repeat(43),
      VAPID_SUBJECT: "it@example.in",
    });
    expect(() => getEnv()).toThrow(/VAPID_SUBJECT/);
  });
});
