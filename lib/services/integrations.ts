import "server-only";
import { randomBytes } from "node:crypto";
import type { SessionUser } from "@/lib/auth/session";
import { decryptSecret, encryptSecret, safeEqual } from "@/lib/crypto";
import { db } from "@/lib/db/pool";
import { writeAudit } from "@/lib/db/queries/audit";
import { recordIntake } from "@/lib/db/queries/intakes";
import {
  bindGoogleFormId,
  createGoogleForm,
  getForm,
  getMetaPage,
  listGoogleKeys,
  markBackfill,
  setFormFields,
  setPageState,
  updateForm,
  upsertMetaForm,
  upsertMetaPage,
  type FormField,
  type FormPatch,
  type IntegrationForm,
} from "@/lib/db/queries/integrations";
import { autoDetectMapping } from "@/lib/domain/lead-fields";
import { badRequest, notFound } from "@/lib/errors";
import {
  fetchFormLeads,
  fieldDataToRecord,
  getPage,
  GraphError,
  isPageSubscribed,
  listPageForms,
  metaConfigured,
  subscribePage,
} from "@/lib/integrations/meta/graph";
import { processIntake } from "@/lib/services/intake-processor";
import { getRefLists } from "@/lib/services/intake";

const graphMessage = (err: unknown) =>
  err instanceof GraphError ? `Facebook says: ${err.message}` : "Could not reach Facebook. Try again.";

function requireMeta() {
  if (!metaConfigured()) {
    throw badRequest("Set META_APP_ID, META_APP_SECRET and META_VERIFY_TOKEN in the server environment first.");
  }
}

async function metaSourceId(): Promise<string | null> {
  return (await getRefLists()).sources.find((s) => s.code === "meta")?.id ?? null;
}

// ---------------------------------------------------------------------------
// Google Ads
// ---------------------------------------------------------------------------

export const newGoogleKey = () => randomBytes(18).toString("base64url");

/**
 * The form a Google delivery belongs to. The key proves it's ours; the form id picks the row.
 * One key may be pasted on several Google forms: an unseen form id gets its own row, copying
 * the settings of the form that key was created for.
 */
export async function resolveGoogleForm(key: string, formId: string | null): Promise<IntegrationForm | null> {
  const matches = (await listGoogleKeys()).filter((k) => safeEqual(k.googleKey, key));
  if (matches.length === 0) return null;
  const forms = (await Promise.all(matches.map((m) => getForm(m.id)))).filter((f): f is IntegrationForm => !!f);
  if (!formId) return forms[0] ?? null;
  const exact = forms.find((f) => f.externalFormId === formId);
  if (exact) return exact;
  const pending = forms.find((f) => f.externalFormId.startsWith("pending:"));
  if (pending) {
    await bindGoogleFormId(db, pending.id, formId);
    return (await getForm(pending.id)) ?? pending;
  }
  const template = forms[0];
  const id = await createGoogleForm(db, {
    formName: `${template.formName ?? "Google form"} (form ${formId})`,
    externalFormId: formId,
    googleKey: template.googleKey!,
    defaultSourceId: template.defaultSourceId,
    createdBy: null,
  }).catch(() => null);
  if (!id) return template;
  await updateForm(db, id, {
    defaultCentreId: template.defaultCentreId,
    defaultProgramId: template.defaultProgramId,
    defaultClassId: template.defaultClassId,
    defaultAssigneeId: template.defaultAssigneeId,
    fieldMapping: template.fieldMapping,
    valueMapping: template.valueMapping,
  });
  return getForm(id);
}

export async function addGoogleForm(actor: SessionUser, input: { formName: string; externalFormId?: string | null }) {
  const refs = await getRefLists();
  const id = await createGoogleForm(db, {
    formName: input.formName,
    externalFormId: input.externalFormId?.trim() || `pending:${randomBytes(6).toString("hex")}`,
    googleKey: newGoogleKey(),
    defaultSourceId: refs.sources.find((s) => s.code === "google_ads")?.id ?? null,
    createdBy: actor.id,
  });
  await writeAudit(db, {
    actorId: actor.id,
    entityType: "integration_form",
    entityId: id,
    action: "create",
    diff: { platform: "google_ads" },
  });
  return { id };
}

// ---------------------------------------------------------------------------
// Meta Pages
// ---------------------------------------------------------------------------

/** Verifies the token by reading the Page, stores it encrypted, subscribes to leadgen and pulls its forms. */
export async function connectMetaPage(actor: SessionUser, input: { pageId: string; accessToken: string }) {
  requireMeta();
  let page: { id: string; name: string };
  try {
    page = await getPage(input.pageId, input.accessToken);
  } catch (err) {
    throw badRequest(`That token can't read Page ${input.pageId}. ${graphMessage(err)}`);
  }
  const id = await upsertMetaPage(db, {
    pageId: page.id,
    pageName: page.name,
    tokenEncrypted: encryptSecret(input.accessToken),
    createdBy: actor.id,
  });
  await writeAudit(db, {
    actorId: actor.id,
    entityType: "meta_page",
    entityId: id,
    action: "connect",
    diff: { pageId: page.id, pageName: page.name },
  });

  let subscribed = false;
  let subscribeError: string | null = null;
  try {
    subscribed = await subscribePage(page.id, input.accessToken);
    await setPageState(db, id, { isSubscribed: subscribed });
  } catch (err) {
    subscribeError = graphMessage(err);
  }
  let forms = 0;
  let formsError: string | null = null;
  try {
    forms = (await syncPageForms(id)).total;
  } catch (err) {
    formsError = err instanceof Error ? err.message : String(err);
  }
  return { id, pageName: page.name, subscribed, subscribeError, forms, formsError };
}

async function pageToken(pageRowId: string) {
  const page = await getMetaPage(pageRowId);
  if (!page) throw notFound("Page not found.");
  return { page, token: decryptSecret(page.accessTokenEncrypted) };
}

export async function resubscribeMetaPage(pageRowId: string) {
  requireMeta();
  const { page, token } = await pageToken(pageRowId);
  try {
    const ok = (await subscribePage(page.pageId, token)) && (await isPageSubscribed(page.pageId, token));
    await setPageState(db, page.id, { isSubscribed: ok, verified: true });
    return { subscribed: ok };
  } catch (err) {
    await setPageState(db, page.id, { isSubscribed: false });
    throw badRequest(graphMessage(err));
  }
}

export async function setMetaPageActive(actor: SessionUser, pageRowId: string, isActive: boolean) {
  await setPageState(db, pageRowId, { isActive });
  await writeAudit(db, {
    actorId: actor.id,
    entityType: "meta_page",
    entityId: pageRowId,
    action: isActive ? "activate" : "deactivate",
  });
}

/** Lists the Page's lead forms and creates/refreshes a row for each (mappings already set are kept). */
export async function syncPageForms(pageRowId: string) {
  requireMeta();
  const { page, token } = await pageToken(pageRowId);
  let forms;
  try {
    forms = await listPageForms(page.pageId, token);
  } catch (err) {
    throw badRequest(graphMessage(err));
  }
  const sourceId = await metaSourceId();
  let created = 0;
  for (const f of forms) {
    const fields: FormField[] = (f.questions ?? []).map((q) => ({ key: q.key, label: q.label ?? null, sample: null }));
    const r = await upsertMetaForm(db, {
      externalFormId: f.id,
      formName: f.name,
      metaPageRowId: page.id,
      fields,
      suggestedMapping: autoDetectMapping(fields),
      defaultSourceId: sourceId,
      createdBy: null,
    });
    if (r.isNew) created++;
  }
  await setPageState(db, page.id, { verified: true });
  return { total: forms.length, created };
}

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

export async function saveForm(actor: SessionUser, formId: string, patch: FormPatch) {
  const form = await getForm(formId);
  if (!form) throw notFound("Form not found.");
  await updateForm(db, formId, patch);
  await writeAudit(db, {
    actorId: actor.id,
    entityType: "integration_form",
    entityId: formId,
    action: "update",
    diff: { fields: Object.keys(patch) },
  });
}

export async function rotateGoogleKey(actor: SessionUser, formId: string) {
  const form = await getForm(formId);
  if (!form || form.platform !== "google_ads") throw notFound("Form not found.");
  const googleKey = newGoogleKey();
  await updateForm(db, formId, { googleKey });
  await writeAudit(db, { actorId: actor.id, entityType: "integration_form", entityId: formId, action: "rotate_key" });
  return { googleKey };
}

/**
 * Refresh the field list from real data: Meta → the form's questions + latest lead's answers;
 * Google → the last delivery (test or real) we received.
 */
export async function detectFormFields(formId: string): Promise<{ fields: FormField[] }> {
  const form = await getForm(formId);
  if (!form) throw notFound("Form not found.");
  let fields: FormField[] = [];
  if (form.platform === "meta") {
    requireMeta();
    if (!form.metaPageId) throw badRequest("This form isn't linked to a connected Page.");
    const { token } = await pageToken(form.metaPageId);
    try {
      const leads = await fetchFormLeads(form.externalFormId, token, Math.floor(Date.now() / 1000) - 90 * 86400, 1);
      const sample = leads[0] ? fieldDataToRecord(leads[0].field_data) : {};
      const known = new Map(form.fields.map((f) => [f.key, f]));
      for (const [key, value] of Object.entries(sample)) {
        known.set(key, { key, label: known.get(key)?.label ?? null, sample: value });
      }
      fields = [...known.values()];
    } catch (err) {
      throw badRequest(graphMessage(err));
    }
  } else {
    const { rows } = await db.query<{
      payload: { user_column_data?: { column_id?: string; column_name?: string; string_value?: string }[] };
    }>(`SELECT payload FROM lead_intakes WHERE integration_form_id = $1 ORDER BY received_at DESC LIMIT 1`, [formId]);
    const cols = rows[0]?.payload.user_column_data ?? [];
    if (cols.length === 0)
      throw badRequest("Nothing received from Google yet. Use “Send test data” in Google Ads first.");
    fields = cols
      .filter((c) => c.column_id || c.column_name)
      .map((c) => ({
        key: (c.column_id || c.column_name)!,
        label: c.column_name ?? null,
        sample: c.string_value ?? null,
      }));
  }
  const missing = fields.filter((f) => !(f.key in form.fieldMapping));
  await setFormFields(db, formId, fields, autoDetectMapping(missing));
  return { fields };
}

/**
 * Pull the last N days of leads for a Meta form. Each lead goes through the normal intake
 * (idempotent on leadgen_id), so leads we already have are simply counted as "already had".
 */
export async function backfillForm(actor: SessionUser, formId: string, days: number) {
  requireMeta();
  const form = await getForm(formId);
  if (!form || form.platform !== "meta") throw badRequest("Backfill is available for Meta forms.");
  if (!form.metaPageId) throw badRequest("This form isn't linked to a connected Page.");
  const { token } = await pageToken(form.metaPageId);
  const since = Math.floor(Date.now() / 1000) - days * 86400;
  let leads;
  try {
    leads = await fetchFormLeads(form.externalFormId, token, since, 5000);
  } catch (err) {
    throw badRequest(graphMessage(err));
  }
  const summary = { fetched: leads.length, alreadyHad: 0, created: 0, reenquiry: 0, invalid: 0, test: 0, failed: 0 };
  for (const lead of leads) {
    const intake = await recordIntake(db, {
      channel: "meta",
      externalId: lead.id,
      integrationFormId: form.id,
      payload: { leadgen_id: lead.id, form_id: form.externalFormId, lead, backfill: true },
    });
    if (!intake.isNew && intake.outcome !== "pending" && intake.outcome !== "error") {
      summary.alreadyHad++;
      continue;
    }
    const r = await processIntake(intake.id);
    if (r.outcome === "created") summary.created++;
    else if (r.outcome === "reenquiry") summary.reenquiry++;
    else if (r.outcome === "test") summary.test++;
    else if (r.outcome === "invalid") summary.invalid++;
    else if (r.outcome === "error") summary.failed++;
    else summary.alreadyHad++;
  }
  await markBackfill(db, form.id);
  await writeAudit(db, {
    actorId: actor.id,
    entityType: "integration_form",
    entityId: formId,
    action: "backfill",
    diff: { days, ...summary },
  });
  return summary;
}
