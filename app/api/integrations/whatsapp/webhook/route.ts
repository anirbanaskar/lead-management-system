import { NextResponse } from "next/server";
import { route } from "@/lib/api";
import { safeEqual } from "@/lib/crypto";
import { enforceRateLimit } from "@/lib/db/queries/rate-limits";
import { getEnv } from "@/lib/env";
import { verifyMetaSignature } from "@/lib/integrations/meta/graph";
import { logger } from "@/lib/logger";
import { withProject } from "@/lib/db/pool";
import { projectsForWaba } from "@/lib/services/project-routing";
import { processWhatsAppWebhook } from "@/lib/services/whatsapp-webhook";

/**
 * WhatsApp Cloud API webhook (Meta app → WhatsApp → Configuration → Callback URL).
 *   GET  — handshake: echo hub.challenge when hub.verify_token matches META_VERIFY_TOKEN.
 *   POST — X-Hub-Signature-256 checked against the raw body with META_APP_SECRET, then applied:
 *          replies and opt-outs, delivery statuses, template status, quality / limit updates.
 * Meta retries anything that isn't answered with 200, and every step is idempotent.
 */

export const GET = route({ auth: "public" }, async ({ req }) => {
  const env = getEnv();
  const p = req.nextUrl.searchParams;
  const token = p.get("hub.verify_token") ?? "";
  if (p.get("hub.mode") === "subscribe" && env.META_VERIFY_TOKEN && token && safeEqual(token, env.META_VERIFY_TOKEN)) {
    return new Response(p.get("hub.challenge") ?? "", { status: 200, headers: { "content-type": "text/plain" } });
  }
  return new Response("Forbidden", { status: 403 });
});

export const POST = route({ auth: "public", csrf: false }, async ({ req, ip }) => {
  const secret = getEnv().META_APP_SECRET;
  if (!secret) return NextResponse.json({ error: "WhatsApp webhook is not configured." }, { status: 503 });
  // Meta delivers bursts (statuses for a whole campaign): a generous per-IP limit.
  await enforceRateLimit(`webhook:whatsapp:${ip ?? "unknown"}`, 3000);

  const raw = await req.text();
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), secret)) {
    logger.warn("whatsapp webhook: bad signature", { ip });
    return new Response("Invalid signature", { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }
  // Each WhatsApp Business Account's entries go to the project(s) using a number on it.
  const entries = (body as { entry?: { id?: string }[] })?.entry;
  const byWaba = new Map<string, unknown[]>();
  for (const e of Array.isArray(entries) ? entries : []) {
    if (typeof e?.id === "string") byWaba.set(e.id, [...(byWaba.get(e.id) ?? []), e]);
  }
  for (const [wabaId, list] of byWaba) {
    const projects = await projectsForWaba(wabaId);
    if (projects.length === 0) logger.warn("whatsapp webhook: account no project uses", { wabaId });
    for (const projectId of projects) {
      await withProject(projectId, () => processWhatsAppWebhook({ ...(body as object), entry: list }));
    }
  }
  return new Response("EVENT_RECEIVED", { status: 200, headers: { "content-type": "text/plain" } });
});
