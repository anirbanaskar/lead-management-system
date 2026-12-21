import { NextResponse, type NextRequest } from "next/server";
import { route } from "@/lib/api";
import { safeEqual } from "@/lib/crypto";
import { db, withProject } from "@/lib/db/pool";
import { recordIntake } from "@/lib/db/queries/intakes";
import { enforceRateLimit } from "@/lib/db/queries/rate-limits";
import { normKey } from "@/lib/domain/lead-fields";
import { UTM_PARAMS, utmFromUrl } from "@/lib/domain/utm";
import { getEnv } from "@/lib/env";
import { badRequest, HttpError, unauthorized } from "@/lib/errors";
import { processIntake } from "@/lib/services/intake-processor";
import { projectForWebsiteWebhook } from "@/lib/services/project-routing";

/**
 * Generic inbound webhook for the website and landing pages.
 *
 *   POST /api/webhooks/leads
 *   x-webhook-secret: <INBOUND_WEBHOOK_SECRET>      (or Authorization: Bearer …, or ?secret=…)
 *   { "name": "Asha Rao", "phone": "98765 43210", "email": "...", "class": "Class 10", "program": "NEET",
 *     "centre": "Salt Lake", "city": "Kolkata", "utm_source": "google", "external_id": "form-123", ... }
 *
 * JSON, form-encoded and multipart bodies are accepted. Field names are matched loosely
 * ("Mobile No", "mobile", "phone_number" all work); unknown fields are kept on the lead as extra fields.
 * `external_id` (or an Idempotency-Key header) makes retries safe.
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, x-webhook-secret, authorization, idempotency-key",
  "Access-Control-Max-Age": "86400",
};

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

function providedSecret(req: NextRequest): string | null {
  const h = req.headers.get("x-webhook-secret");
  if (h) return h;
  const auth = req.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return req.nextUrl.searchParams.get("secret");
}

/** One level of nesting is flattened: { utm: { source: "x" } } → utm_source. */
function flatten(input: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === null || v === undefined) continue;
    if (typeof v === "object" && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) {
        if (v2 !== null && typeof v2 !== "object") out[`${k}_${k2}`] = String(v2);
      }
    } else if (Array.isArray(v)) {
      out[k] = v.filter((x) => x !== null && typeof x !== "object").join(", ");
    } else {
      out[k] = String(v);
    }
  }
  return out;
}

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  const type = req.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) {
      const json = await req.json();
      if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error();
      return json as Record<string, unknown>;
    }
    if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
      const form = await req.formData();
      const out: Record<string, unknown> = {};
      for (const [k, v] of form.entries()) if (typeof v === "string") out[k] = v;
      return out;
    }
  } catch {
    throw badRequest("Could not read the request body.");
  }
  throw badRequest("Send JSON (application/json) or a form post.");
}

const META_KEYS = new Set(["secret", "form", "form_name", "external_id", "externalid"]);

const handler = route({ auth: "public", csrf: false }, async ({ req, ip }) => {
  const secret = getEnv().INBOUND_WEBHOOK_SECRET;
  if (!secret) throw new HttpError(503, "The website webhook is not configured.", "not_configured");
  await enforceRateLimit(`webhook:leads:${ip ?? "unknown"}`, 120);
  const given = providedSecret(req);
  if (!given || !safeEqual(given, secret)) throw unauthorized("Invalid webhook secret.");

  const projectId = await projectForWebsiteWebhook();
  if (!projectId) throw new HttpError(503, "The website webhook is not configured.", "not_configured");

  const raw = await readBody(req);
  if (JSON.stringify(raw).length > 50_000) throw badRequest("Payload too large.");
  return withProject(projectId, () => accept(req, raw, ip));
});

/**
 * UTMs the body didn't send: from the webhook URL (?utm_source=… on the form's action URL), else from
 * the Referer, which is the landing page when a browser form posts directly.
 */
function addMissingUtm(req: NextRequest, flat: Record<string, string>): void {
  const have = new Set(Object.keys(flat).map(normKey));
  const fromReferer = utmFromUrl(req.headers.get("referer"));
  for (const k of UTM_PARAMS) {
    if (have.has(normKey(k))) continue;
    const v = req.nextUrl.searchParams.get(k)?.trim().slice(0, 200) || fromReferer[k];
    if (v) flat[k] = v;
  }
}

async function accept(req: NextRequest, raw: Record<string, unknown>, ip: string | null) {
  const flat = flatten(raw);
  addMissingUtm(req, flat);
  const externalId = (flat.external_id || flat.externalId || req.headers.get("idempotency-key") || "").slice(0, 200);
  const fields = Object.fromEntries(Object.entries(flat).filter(([k]) => !META_KEYS.has(k.toLowerCase())));

  const intake = await recordIntake(db, {
    channel: "webhook",
    externalId: externalId || null,
    payload: { fields, form: flat.form_name || flat.form || null, ip, userAgent: req.headers.get("user-agent") },
  });
  if (!intake.isNew && intake.outcome !== "pending" && intake.outcome !== "error") {
    return NextResponse.json({ ok: true, duplicate: true, outcome: intake.outcome }, { headers: CORS });
  }
  const r = await processIntake(intake.id);
  if (r.outcome === "invalid") {
    return NextResponse.json({ ok: false, error: r.error }, { status: 422, headers: CORS });
  }
  if (r.outcome === "error") {
    // Stored; the scheduler retries it.
    return NextResponse.json({ ok: true, queued: true }, { status: 202, headers: CORS });
  }
  return NextResponse.json(
    { ok: true, outcome: r.outcome },
    { status: r.outcome === "created" ? 201 : 200, headers: CORS },
  );
}

export const POST = handler;
