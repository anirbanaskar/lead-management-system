import "server-only";
import { decryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db/pool";
import {
  claimRetryIntakes,
  failIntake,
  finishIntake,
  getIntake,
  touchIntegrationForm,
  type IntakeRow,
} from "@/lib/db/queries/intakes";
import {
  getForm,
  getFormByExternalId,
  getMetaPageByPageId,
  upsertMetaForm,
  type FormField,
  type IntegrationForm,
} from "@/lib/db/queries/integrations";
import { autoDetectMapping, type FieldMapping } from "@/lib/domain/lead-fields";
import {
  fetchLead,
  fieldDataToRecord,
  getForm as getMetaForm,
  GraphError,
  type MetaLead,
} from "@/lib/integrations/meta/graph";
import { googleRecord, type GoogleLeadPayload } from "@/lib/integrations/google-ads/payload";
import { logger } from "@/lib/logger";
import { kickPushDispatch } from "@/lib/push/kick";
import { buildLead, CHANNEL_LABEL, getRefLists, ingest, type IngestResult, type RefLists } from "@/lib/services/intake";

/**
 * Turns a stored lead_intakes row into a lead. Called right after a webhook is accepted
 * (via `after()`), by backfill, and by the scheduler for anything pending or failed.
 * Safe to call twice: finished intakes are left alone.
 */

export type ProcessResult =
  | { outcome: IngestResult["outcome"]; leadId: string; reopened?: boolean }
  | { outcome: "invalid" | "test" | "skipped" | "error"; leadId?: undefined; error: string };

class Permanent extends Error {}

function sourceIdFor(refs: RefLists, code: string): string {
  const s = refs.sources.find((x) => x.code === code) ?? refs.sources[0];
  if (!s) throw new Error("No active lead source configured");
  return s.id;
}

async function activeCaller(userId: string | null): Promise<string | undefined> {
  if (!userId) return undefined;
  const { rows } = await db.query(`SELECT 1 FROM users WHERE id = $1 AND is_active AND role = 'caller'`, [userId]);
  return rows.length ? userId : undefined;
}

const TEST_MARK = /<test lead|dummy data for/i;
const isMetaTestLead = (rec: Record<string, string>) => Object.values(rec).some((v) => TEST_MARK.test(v));

async function ensureMetaForm(formId: string, pageRowId: string | null, token: string, lead: MetaLead) {
  const existing = await getFormByExternalId("meta", formId);
  if (existing) return existing;
  let name: string | null = null;
  let fields: FormField[] = lead.field_data.map((f) => ({
    key: f.name,
    label: null,
    sample: f.values?.join(", ") ?? null,
  }));
  try {
    const form = await getMetaForm(formId, token);
    name = form.name;
    if (form.questions?.length) {
      const sample = fieldDataToRecord(lead.field_data);
      fields = form.questions.map((q) => ({ key: q.key, label: q.label ?? null, sample: sample[q.key] ?? null }));
    }
  } catch (err) {
    logger.warn("meta form lookup failed", { formId, err: String(err) });
  }
  const refs = await getRefLists();
  await upsertMetaForm(db, {
    externalFormId: formId,
    formName: name,
    metaPageRowId: pageRowId,
    fields,
    suggestedMapping: autoDetectMapping(fields),
    defaultSourceId: sourceIdFor(refs, "meta"),
    createdBy: null,
  });
  return (await getFormByExternalId("meta", formId))!;
}

async function processMeta(intake: IntakeRow): Promise<ProcessResult> {
  const p = intake.payload as { leadgen_id?: string; page_id?: string; form_id?: string; lead?: MetaLead };
  let lead = p.lead;
  let token = "";
  let pageRowId: string | null = null;
  if (p.page_id) {
    const page = await getMetaPageByPageId(String(p.page_id));
    if (!page) throw new Error(`Facebook Page ${p.page_id} isn't connected yet (Settings → Integrations)`);
    if (!page.isActive) throw new Permanent(`Facebook Page ${page.pageName ?? p.page_id} is switched off`);
    token = decryptSecret(page.accessTokenEncrypted);
    pageRowId = page.id;
  }
  if (!lead) {
    if (!p.leadgen_id) throw new Permanent("Webhook event has no leadgen_id");
    if (!token) throw new Permanent("Webhook event has no page_id");
    lead = await fetchLead(String(p.leadgen_id), token);
  }
  const formId = lead.form_id ?? p.form_id;
  if (!formId) throw new Permanent("Lead has no form id");
  const form = intake.integrationFormId
    ? ((await getForm(intake.integrationFormId)) ?? (await ensureMetaForm(formId, pageRowId, token, lead)))
    : await ensureMetaForm(formId, pageRowId, token, lead);

  const record = fieldDataToRecord(lead.field_data ?? []);
  if (isMetaTestLead(record)) {
    await touchIntegrationForm(db, form.id, { test: true });
    await finishIntake(db, intake.id, { outcome: "test", integrationFormId: form.id, error: "Meta test lead" });
    return { outcome: "test", error: "Meta test lead (not added to the calling queue)" };
  }
  return ingestFromForm(intake, form, record, {
    externalLeadId: lead.id,
    campaignId: lead.campaign_id ?? null,
    campaignName: lead.campaign_name ?? null,
    adsetId: lead.adset_id ?? null,
    adsetName: lead.adset_name ?? null,
    adId: lead.ad_id ?? null,
    adName: lead.ad_name ?? null,
    rawPayload: lead,
  });
}

async function processGoogle(intake: IntakeRow): Promise<ProcessResult> {
  const body = intake.payload as unknown as GoogleLeadPayload;
  const form = intake.integrationFormId ? await getForm(intake.integrationFormId) : null;
  if (!form) throw new Permanent("No Google Ads form matches this delivery");
  if (body.is_test) {
    await touchIntegrationForm(db, form.id, { test: true });
    await finishIntake(db, intake.id, { outcome: "test", error: "Google test lead" });
    return { outcome: "test", error: "Google test lead (not added to the calling queue)" };
  }
  return ingestFromForm(intake, form, googleRecord(body), {
    externalLeadId: body.lead_id ?? null,
    campaignId: body.campaign_id != null ? String(body.campaign_id) : null,
    adsetId: body.adgroup_id != null ? String(body.adgroup_id) : null,
    adId: body.creative_id != null ? String(body.creative_id) : null,
    rawPayload: body,
  });
}

async function ingestFromForm(
  intake: IntakeRow,
  form: IntegrationForm,
  record: Record<string, string>,
  a: {
    externalLeadId: string | null;
    campaignId?: string | null;
    campaignName?: string | null;
    adsetId?: string | null;
    adsetName?: string | null;
    adId?: string | null;
    adName?: string | null;
    rawPayload: unknown;
  },
): Promise<ProcessResult> {
  if (!form.isActive) throw new Permanent(`Form "${form.formName ?? form.externalFormId}" is switched off`);
  const refs = await getRefLists();
  const mapping: FieldMapping =
    Object.keys(form.fieldMapping).length > 0
      ? form.fieldMapping
      : autoDetectMapping(Object.keys(record).map((key) => ({ key })));
  const built = buildLead(record, mapping, {
    refs,
    valueMapping: form.valueMapping,
    defaults: {
      centreId: form.defaultCentreId,
      classId: form.defaultClassId,
      programId: form.defaultProgramId,
      sourceId: form.defaultSourceId,
    },
    fallbackSourceId: sourceIdFor(refs, form.platform),
    attribution: {
      integrationFormId: form.id,
      externalLeadId: a.externalLeadId,
      campaignId: a.campaignId ?? null,
      campaignName: a.campaignName ?? null,
      adsetId: a.adsetId ?? null,
      adsetName: a.adsetName ?? null,
      adId: a.adId ?? null,
      adName: a.adName ?? null,
      formName: form.formName,
    },
    rawPayload: a.rawPayload,
  });
  if (!built.lead) throw new Permanent(built.invalid ?? "Unusable lead");
  const assigneeId = await activeCaller(form.defaultAssigneeId);
  const r = await ingest(built.lead, {
    intakeId: intake.id,
    channel: intake.channel,
    actorId: null,
    assigneeId,
    assignReason: "form_default",
    label: [CHANNEL_LABEL[intake.channel], form.formName].filter(Boolean).join(" · "),
  });
  return { outcome: r.outcome, leadId: r.leadId, reopened: r.reopened };
}

async function processWebhook(intake: IntakeRow): Promise<ProcessResult> {
  const record = (intake.payload.fields ?? {}) as Record<string, unknown>;
  const refs = await getRefLists();
  const mapping = autoDetectMapping(Object.keys(record).map((key) => ({ key })));
  const built = buildLead(record, mapping, {
    refs,
    fallbackSourceId: sourceIdFor(refs, "website"),
    rawPayload: intake.payload,
    attribution: {
      formName: typeof intake.payload.form === "string" ? intake.payload.form.slice(0, 200) : null,
      externalLeadId: intake.externalId,
    },
  });
  if (!built.lead) throw new Permanent(built.invalid ?? "Unusable lead");
  const r = await ingest(built.lead, {
    intakeId: intake.id,
    channel: "webhook",
    actorId: null,
    label: [CHANNEL_LABEL.webhook, built.lead.formName].filter(Boolean).join(" · "),
  });
  return { outcome: r.outcome, leadId: r.leadId, reopened: r.reopened };
}

export async function processIntake(intakeId: string): Promise<ProcessResult> {
  const intake = await getIntake(intakeId);
  if (!intake) return { outcome: "error", error: "Intake not found" };
  if (intake.outcome !== "pending" && intake.outcome !== "error") {
    return intake.leadId
      ? { outcome: intake.outcome as IngestResult["outcome"], leadId: intake.leadId }
      : { outcome: intake.outcome as "invalid", error: "Already processed" };
  }
  try {
    switch (intake.channel) {
      case "meta":
        return await processMeta(intake);
      case "google_ads":
        return await processGoogle(intake);
      case "webhook":
        return await processWebhook(intake);
      default:
        throw new Permanent(`Channel ${intake.channel} is not processed here`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof Permanent) {
      await finishIntake(db, intake.id, { outcome: "invalid", error: message });
      return { outcome: "invalid", error: message };
    }
    logger.warn("intake failed; will retry", {
      intakeId,
      channel: intake.channel,
      err: message,
      graphCode: err instanceof GraphError ? err.code : undefined,
    });
    await failIntake(db, intake.id, message);
    return { outcome: "error", error: message };
  } finally {
    // Runs outside a request when called from after() / the scheduler: send the new alerts now.
    kickPushDispatch();
  }
}

/** Scheduler: anything accepted but not finished (server restarted mid-way) or failed earlier. */
export async function retryDueIntakes(): Promise<number> {
  const ids = await claimRetryIntakes(20);
  for (const id of ids) await processIntake(id);
  return ids.length;
}
