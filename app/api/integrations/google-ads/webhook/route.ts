import { after, NextResponse } from "next/server";
import { route } from "@/lib/api";
import { db, withProject } from "@/lib/db/pool";
import { recordIntake } from "@/lib/db/queries/intakes";
import { setFormFields } from "@/lib/db/queries/integrations";
import { enforceRateLimit } from "@/lib/db/queries/rate-limits";
import { autoDetectMapping } from "@/lib/domain/lead-fields";
import { googleFields, googleLeadSchema } from "@/lib/integrations/google-ads/payload";
import { logger } from "@/lib/logger";
import { processIntake } from "@/lib/services/intake-processor";
import { resolveGoogleForm } from "@/lib/services/integrations";
import { projectForGoogleKey } from "@/lib/services/project-routing";

/**
 * Google Ads lead form webhook. Paste this URL and the form's key into Google Ads
 * (Lead form → Lead delivery → Webhook integration). Each POST is one lead.
 * We check `google_key`, store the lead (idempotent on lead_id), answer 200 straight away and
 * create the lead right after. Test leads ("Send test data") are recorded but not queued for calling.
 */
export const POST = route({ auth: "public", csrf: false, body: googleLeadSchema }, async ({ body, ip }) => {
  await enforceRateLimit(`webhook:google:${ip ?? "unknown"}`, 300);

  const formId = body.form_id != null ? String(body.form_id) : null;
  const projectId = await projectForGoogleKey(body.google_key);
  const form = projectId && (await withProject(projectId, () => resolveGoogleForm(body.google_key, formId)));
  if (!projectId || !form) {
    logger.warn("google webhook: unknown key", { ip, formId });
    return NextResponse.json({ error: "Invalid google_key" }, { status: 403 });
  }
  return withProject(projectId, async () => {
    const { google_key: _secret, ...payload } = body; // never store the key with the lead
    void _secret;
    const isTest = body.is_test === true;
    const intake = await recordIntake(db, {
      channel: "google_ads",
      // Google re-sends the same test lead_id; keep every test delivery so "last test" is visible.
      externalId: isTest || !body.lead_id ? null : body.lead_id,
      integrationFormId: form.id,
      payload: payload as Record<string, unknown>,
      isTest,
    });

    // The first delivery (usually "Send test data") teaches us the form's columns.
    if (isTest || form.fields.length === 0) {
      const fields = googleFields(body);
      const missing = fields.filter((f) => !(f.key in form.fieldMapping));
      await setFormFields(db, form.id, fields, autoDetectMapping(missing, {}));
    }

    if (intake.isNew || intake.outcome === "pending" || intake.outcome === "error") {
      after(() => withProject(projectId, () => processIntake(intake.id)));
    }
    return NextResponse.json({});
  });
});
