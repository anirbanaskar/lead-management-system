import { after, NextResponse } from "next/server";
import { route } from "@/lib/api";
import { safeEqual } from "@/lib/crypto";
import { db, withProject } from "@/lib/db/pool";
import { recordIntake } from "@/lib/db/queries/intakes";
import { enforceRateLimit } from "@/lib/db/queries/rate-limits";
import { getEnv } from "@/lib/env";
import { HttpError } from "@/lib/errors";
import { metaConfigured, verifyMetaSignature } from "@/lib/integrations/meta/graph";
import { logger } from "@/lib/logger";
import { processIntake } from "@/lib/services/intake-processor";
import { projectForMetaPage } from "@/lib/services/project-routing";

/**
 * Meta Lead Ads webhook (Page → `leadgen` field).
 *   GET  — subscription handshake: echo hub.challenge when hub.verify_token matches META_VERIFY_TOKEN.
 *   POST — X-Hub-Signature-256 is checked against the raw body with META_APP_SECRET; each leadgen event
 *          is stored (idempotent on leadgen_id) and we answer 200 at once. The full lead is fetched from
 *          the Graph API right after the response; failures are retried by the scheduler.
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

interface LeadgenChange {
  field?: string;
  value?: { leadgen_id?: string | number; page_id?: string | number; form_id?: string | number } & Record<
    string,
    unknown
  >;
}

export const POST = route({ auth: "public", csrf: false }, async ({ req, ip }) => {
  if (!metaConfigured()) throw new HttpError(503, "Meta integration is not configured.", "not_configured");
  await enforceRateLimit(`webhook:meta:${ip ?? "unknown"}`, 600);

  const raw = await req.text();
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), getEnv().META_APP_SECRET!)) {
    logger.warn("meta webhook: bad signature", { ip });
    return new Response("Invalid signature", { status: 401 });
  }

  let body: { object?: string; entry?: { id?: string; changes?: LeadgenChange[] }[] };
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }
  if (body.object !== "page") return NextResponse.json({ ok: true, ignored: true });

  // Each lead goes to the project that connected its Page; unknown Pages are ignored.
  const toProcess: { projectId: string; intakeId: string }[] = [];
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "leadgen" || !change.value?.leadgen_id) continue;
      const v = change.value;
      const pageId = String(v.page_id ?? entry.id ?? "");
      const projectId = pageId ? await projectForMetaPage(pageId) : null;
      if (!projectId) {
        logger.warn("meta webhook: lead for a Page no project has connected", { pageId });
        continue;
      }
      const intake = await withProject(projectId, () =>
        recordIntake(db, {
          channel: "meta",
          externalId: String(v.leadgen_id),
          payload: {
            ...v,
            leadgen_id: String(v.leadgen_id),
            page_id: String(v.page_id ?? entry.id ?? ""),
            form_id: v.form_id != null ? String(v.form_id) : undefined,
          },
        }),
      );
      if (intake.isNew || intake.outcome === "pending" || intake.outcome === "error")
        toProcess.push({ projectId, intakeId: intake.id });
    }
  }

  if (toProcess.length > 0) {
    after(async () => {
      for (const t of toProcess) await withProject(t.projectId, () => processIntake(t.intakeId));
    });
  }
  return new Response("EVENT_RECEIVED", { status: 200, headers: { "content-type": "text/plain" } });
});
