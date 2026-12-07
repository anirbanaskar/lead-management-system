import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Static checks over every Route Handler in app/api. They make sure a new route can't ship
 * without an explicit access rule, that public endpoints carry their own secret / signature /
 * rate-limit check, and that admin-only areas never open up to Callers.
 */

const API = path.resolve(__dirname, "../app/api");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : name === "route.ts" ? [p] : [];
  });
}

interface RouteFile {
  rel: string; // e.g. "leads/[id]/route.ts"
  src: string;
  methods: string[];
  /** Every auth: value used in route({ … }) calls, resolved to "public" | "user" | "role:a,b". */
  auth: string[];
}

function resolveAuth(raw: string, src: string): string {
  if (raw.startsWith('"')) return raw.slice(1, -1);
  let list = raw;
  if (!raw.startsWith("[")) {
    const m = new RegExp(`const ${raw}\\s*=\\s*(\\[[^\\]]*\\])`).exec(src);
    if (!m) return `unresolved:${raw}`;
    list = m[1];
  }
  const roles = [...list.matchAll(/"([a-z_]+)"/g)].map((x) => x[1]).sort();
  return `role:${roles.join(",")}`;
}

const files: RouteFile[] = walk(API).map((abs) => {
  const src = readFileSync(abs, "utf8");
  const methods = METHODS.filter((m) =>
    new RegExp(`export (const|async function|function) ${m}\\b|as ${m}\\b`).test(src),
  );
  const auth = [...src.matchAll(/auth:\s*(\[[^\]]*\]|"[a-z]+"|[A-Z_]+)\s*[,}]/g)].map((m) => resolveAuth(m[1], src));
  return { rel: path.relative(API, abs).split(path.sep).join("/"), src, methods, auth };
});

const byRel = (rel: string) => files.find((f) => f.rel === rel)!;

/** Endpoints that need no session, and the check each one must perform instead. */
const PUBLIC: Record<string, RegExp[]> = {
  "auth/login/route.ts": [/hitRateLimit/, /assertSameOrigin|route\(/],
  // …and, having no session, each picks its project explicitly (Milestone 10).
  "webhooks/leads/route.ts": [/enforceRateLimit/, /safeEqual/, /withProject\(/],
  "integrations/meta/webhook/route.ts": [/enforceRateLimit/, /verifyMetaSignature/, /projectForMetaPage/],
  "integrations/google-ads/webhook/route.ts": [/enforceRateLimit/, /resolveGoogleForm/, /projectForGoogleKey/],
  "integrations/whatsapp/webhook/route.ts": [/enforceRateLimit/, /verifyMetaSignature/, /projectsForWaba/],
  "integrations/whatsapp/media/[token]/route.ts": [/enforceRateLimit/, /readMediaToken/, /withProject\(/],
  "jobs/tick/route.ts": [/assertCronSecret\(req\)/],
  "jobs/sheets-sync/route.ts": [/assertCronSecret\(req\)/, /forEachProject/],
};

/** Not built on route(): must stay free of data access. */
const NO_SESSION_STATIC: Record<string, RegExp> = {
  "health/route.ts": /SELECT 1/,
  "integrations/whatsapp/[...path]/route.ts": /status: 501/,
};

const ADMIN_ONLY = [
  /^users\//,
  /^sync\//,
  /^imports\//,
  /^callers\//,
  /^dashboard\//,
  /^leads\/(export|ids|bulk)\b/,
  /^leads\/\[id\]\/(assign|stage)\//,
  /^calls\/export\//,
  /^whatsapp\/(account|access|opt-outs|images\/route|designs\/route|templates\/(sync|\[id\]\/(image|submit|archive)))\b/,
  /^settings\/(app|assignment-rules|\[taxonomy\]\/(reorder|\[id\]))\b/,
];

const SUPER_ADMIN_ONLY = [
  /^integrations\/(forms|meta\/pages|intakes)\b/,
  /^sync\/full-resync\//,
  /^whatsapp\/account\b/,
  /^platform\//, // creating, renaming, deactivating and switching projects
];

describe("API route access rules", () => {
  it("finds the route files", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("never exposes DELETE (leads, calls and history are permanent)", () => {
    expect(files.filter((f) => f.methods.includes("DELETE")).map((f) => f.rel)).toEqual([]);
  });

  it("builds every handler with route() and an explicit auth rule", () => {
    const missing = files.filter((f) => !(f.rel in NO_SESSION_STATIC)).filter((f) => f.auth.length === 0);
    expect(missing.map((f) => f.rel)).toEqual([]);
    for (const f of files)
      expect(
        f.auth.filter((a) => a.startsWith("unresolved")),
        f.rel,
      ).toEqual([]);
  });

  it("keeps the session-less static routes free of data", () => {
    for (const [rel, must] of Object.entries(NO_SESSION_STATIC)) {
      const f = byRel(rel);
      expect(f, rel).toBeDefined();
      expect(f.src).toMatch(must);
      expect(f.src).not.toMatch(/queries\/|services\//);
    }
  });

  it("allows public access only where a secret, signature or rate limit takes its place", () => {
    const publicFiles = files.filter((f) => f.auth.includes("public")).map((f) => f.rel);
    expect(publicFiles.sort()).toEqual(Object.keys(PUBLIC).sort());
    for (const [rel, checks] of Object.entries(PUBLIC)) {
      for (const c of checks) expect(byRel(rel).src, `${rel} must match ${c}`).toMatch(c);
    }
  });

  it("disables CSRF only on public endpoints (secret-header / signed callers)", () => {
    const offenders = files.filter((f) => /csrf:\s*false/.test(f.src) && !(f.rel in PUBLIC)).map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it("never lets Callers into admin-only areas", () => {
    for (const f of files.filter((x) => ADMIN_ONLY.some((re) => re.test(x.rel)))) {
      for (const a of f.auth) {
        expect(a, f.rel).toMatch(/^role:/);
        expect(a, f.rel).not.toContain("caller");
      }
    }
  });

  it("keeps integrations and full resync to the Super Admin", () => {
    for (const f of files.filter((x) => SUPER_ADMIN_ONLY.some((re) => re.test(x.rel)))) {
      for (const a of f.auth) expect(a, f.rel).toBe("role:super_admin");
    }
  });
});
