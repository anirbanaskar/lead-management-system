import "server-only";
import type { SessionUser } from "@/lib/auth/session";
import { db } from "@/lib/db/pool";
import { writeAudit } from "@/lib/db/queries/audit";
import {
  getDesign,
  getImage,
  getTemplate,
  insertDesign,
  insertImage,
  insertTemplate,
  listDesigns,
  listTemplates,
  setTemplateStatusByMetaId,
  updateDesign,
  updateTemplate,
  upsertSyncedTemplate,
  type TemplateStatus,
  type TemplateWrite,
  type WaTemplateRow,
} from "@/lib/db/queries/wa-campaigns";
import { withTransaction } from "@/lib/db/tx";
import {
  fromMetaComponents,
  sanitizeLayers,
  toMetaComponents,
  validateTemplate,
  varNumbers,
  type DesignLayer,
} from "@/lib/domain/wa-templates";
import { getEnv } from "@/lib/env";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import {
  createTemplate,
  editTemplate,
  GraphError,
  listTemplates as listMetaTemplates,
  uploadSampleForTemplate,
} from "@/lib/integrations/whatsapp/graph";
import { logger } from "@/lib/logger";
import { assertWhatsApp, explainGraphError, waCredentials } from "@/lib/services/whatsapp";
import { imageInfo, MAX_IMAGE_BYTES, renderDesign } from "@/lib/whatsapp/images";
import type { TemplateInput } from "@/lib/validation/whatsapp";

/** Templates and designs are made by Admins (with WhatsApp access) and the Super Admin. */
export function canManageTemplates(u: SessionUser): boolean {
  return u.waEnabled && u.waAccess && (u.role === "super_admin" || u.role === "admin");
}

export function assertTemplateManager(u: SessionUser): void {
  assertWhatsApp(u);
  if (!canManageTemplates(u)) throw forbidden("Only Admins make templates and designs. You can use approved ones.");
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

export async function uploadImage(u: SessionUser, file: { name: string; bytes: Buffer }) {
  assertTemplateManager(u);
  if (file.bytes.length === 0) throw badRequest("The file is empty.");
  if (file.bytes.length > MAX_IMAGE_BYTES) throw badRequest("WhatsApp images can be at most 5 MB.");
  const info = imageInfo(file.bytes);
  if (!info) throw badRequest("Upload a JPEG or PNG picture.");
  if (info.width < 200 || info.height < 200) throw badRequest("The picture is too small (at least 200 × 200 pixels).");
  if (info.width > 8000 || info.height > 8000)
    throw badRequest("The picture is too large (at most 8000 pixels a side).");
  return insertImage(db, { fileName: file.name.slice(0, 200), ...info, bytes: file.bytes, uploadedBy: u.id });
}

/** Any WhatsApp user may see pictures (they appear in approved templates' previews). */
export async function readImage(u: SessionUser, id: string) {
  assertWhatsApp(u);
  const img = await getImage(id);
  if (!img) throw notFound("Picture not found.");
  return img;
}

// ---------------------------------------------------------------------------
// Designs (personalised images)
// ---------------------------------------------------------------------------

export async function listDesignViews(u: SessionUser) {
  assertWhatsApp(u);
  return listDesigns();
}

export async function getDesignView(u: SessionUser, id: string) {
  assertWhatsApp(u);
  const d = await getDesign(id);
  if (!d) throw notFound("Design not found.");
  return d;
}

export async function saveDesign(
  u: SessionUser,
  id: string | null,
  input: { name: string; baseImageId: string; layers: unknown },
  ip: string | null,
): Promise<{ id: string }> {
  assertTemplateManager(u);
  if (!(await getImage(input.baseImageId))) throw badRequest("Upload the base picture again.");
  const layers = sanitizeLayers(input.layers);
  return withTransaction(async (tx) => {
    let designId = id;
    if (designId) {
      if (!(await getDesign(designId, tx))) throw notFound("Design not found.");
      await updateDesign(tx, designId, { name: input.name, baseImageId: input.baseImageId, layers });
    } else {
      designId = await insertDesign(tx, { name: input.name, baseImageId: input.baseImageId, layers, createdBy: u.id });
    }
    await writeAudit(tx, {
      actorId: u.id,
      entityType: "wa_design",
      entityId: designId,
      action: id ? "update" : "create",
      diff: { layers: [null, layers.length] },
      ip,
    });
    return { id: designId };
  });
}

export async function archiveDesign(u: SessionUser, id: string, archived: boolean) {
  assertTemplateManager(u);
  await updateDesign(db, id, { archived });
  return { ok: true };
}

/** JPEG of a design with sample values (editor preview, template samples). */
export async function previewDesign(
  u: SessionUser,
  input: { baseImageId: string; layers: unknown; fields: Record<string, string> },
): Promise<Buffer> {
  assertWhatsApp(u);
  const base = await getImage(input.baseImageId);
  if (!base) throw notFound("Picture not found.");
  return renderDesign({ base, layers: sanitizeLayers(input.layers) }, input.fields);
}

export async function renderDesignById(designId: string, fields: Record<string, string>): Promise<Buffer> {
  const d = await getDesign(designId);
  if (!d) throw notFound("Design not found.");
  const base = await getImage(d.baseImageId);
  if (!base) throw notFound("Design picture missing.");
  return renderDesign({ base, layers: d.layers as DesignLayer[] }, fields);
}

/** Field names used in a design's layers ("name", "Course" …), for sample values. */
export const designFields = (layers: DesignLayer[]) => [
  ...new Set(layers.flatMap((l) => [...l.text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map((m) => m[1].trim()))),
];

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export async function listTemplateViews(u: SessionUser, archived = false): Promise<WaTemplateRow[]> {
  assertWhatsApp(u);
  // Callers only ever see templates they can send.
  return listTemplates({ approvedOnly: !canManageTemplates(u), archived });
}

export async function getTemplateView(u: SessionUser, id: string): Promise<WaTemplateRow> {
  assertWhatsApp(u);
  const t = await getTemplate(id);
  if (!t || (!canManageTemplates(u) && t.status !== "approved")) throw notFound("Template not found.");
  return t;
}

const editable = (t: WaTemplateRow) => !t.imported && (t.status === "draft" || t.status === "rejected");

function toWrite(input: TemplateInput): TemplateWrite {
  const image = input.headerType === "image";
  return {
    name: input.name,
    language: input.language,
    category: input.category,
    headerType: input.headerType,
    headerText: input.headerType === "text" ? input.headerText : null,
    headerImageMode: image ? input.headerImageMode : null,
    headerImageId: image && input.headerImageMode === "static" ? input.headerImageId : null,
    designId: image && input.headerImageMode === "dynamic" ? input.designId : null,
    body: input.body,
    footer: input.footer,
    buttons: input.buttons,
    examples: {
      body: input.examples.body.slice(0, varNumbers(input.body).length),
      ...(input.examples.header ? { header: input.examples.header } : {}),
      ...(input.examples.url ? { url: input.examples.url } : {}),
    },
  };
}

function checkDraft(w: TemplateWrite) {
  const { errors, warnings } = validateTemplate({ ...w, examples: w.examples });
  if (w.headerType === "image") {
    if (!w.headerImageMode) errors.header = "Choose a picture: the same for everyone, or personalised.";
    else if (w.headerImageMode === "static" && !w.headerImageId) errors.header = "Upload the picture.";
    else if (w.headerImageMode === "dynamic" && !w.designId) errors.header = "Choose a personalised design.";
  }
  return { errors, warnings };
}

/** Save a draft (new or edited). Drafts can be incomplete; submitting checks everything. */
export async function saveTemplate(u: SessionUser, id: string | null, input: TemplateInput, ip: string | null) {
  assertTemplateManager(u);
  const w = toWrite(input);
  if (!/^[a-z0-9_]{1,512}$/.test(w.name))
    throw badRequest("Please check the highlighted fields.", {
      fieldErrors: { name: ["Use lowercase letters, numbers and underscores only."] },
    });
  try {
    return await withTransaction(async (tx) => {
      let templateId = id;
      if (templateId) {
        const t = await getTemplate(templateId, tx);
        if (!t) throw notFound("Template not found.");
        if (!editable(t)) throw conflict("Only drafts and rejected templates can be changed. Make a copy instead.");
        if (t.status === "rejected" && (t.name !== w.name || t.language !== w.language))
          throw badRequest("A rejected template keeps its name and language when it is fixed and resubmitted.");
        await updateTemplate(tx, templateId, w);
      } else {
        templateId = await insertTemplate(tx, w, u.id);
      }
      await writeAudit(tx, {
        actorId: u.id,
        entityType: "wa_template",
        entityId: templateId,
        action: id ? "update" : "create",
        diff: { name: [null, w.name] },
        ip,
      });
      return { id: templateId, ...checkDraft(w) };
    });
  } catch (err) {
    if ((err as { code?: string }).code === "23505")
      throw badRequest("Please check the highlighted fields.", {
        fieldErrors: { name: ["A template with this name and language already exists."] },
      });
    throw err;
  }
}

/** Local-only picture choice for an approved / imported image template (no resubmission needed). */
export async function setTemplateImage(
  u: SessionUser,
  id: string,
  input: { headerImageMode: "static" | "dynamic"; headerImageId: string | null; designId: string | null },
  ip: string | null,
) {
  assertTemplateManager(u);
  const t = await getTemplate(id);
  if (!t) throw notFound("Template not found.");
  if (t.headerType !== "image") throw badRequest("This template has no picture header.");
  if (input.headerImageMode === "static" && !input.headerImageId) throw badRequest("Upload the picture.");
  if (input.headerImageMode === "dynamic" && !(input.designId && (await getDesign(input.designId))))
    throw badRequest("Choose a personalised design.");
  await updateTemplate(db, id, {
    headerImageMode: input.headerImageMode,
    headerImageId: input.headerImageMode === "static" ? input.headerImageId : null,
    designId: input.headerImageMode === "dynamic" ? input.designId : null,
  });
  await writeAudit(db, {
    actorId: u.id,
    entityType: "wa_template",
    entityId: id,
    action: "set_image",
    diff: { mode: [t.headerImageMode, input.headerImageMode] },
    ip,
  });
  return { ok: true };
}

export async function archiveTemplate(u: SessionUser, id: string, archived: boolean) {
  assertTemplateManager(u);
  await updateTemplate(db, id, { archived });
  return { ok: true };
}

const STATUS_MAP: Record<string, TemplateStatus> = {
  APPROVED: "approved",
  PENDING: "pending",
  IN_APPEAL: "pending",
  PENDING_DELETION: "disabled",
  REJECTED: "rejected",
  PAUSED: "paused",
  DISABLED: "disabled",
  DELETED: "disabled",
  ARCHIVED: "disabled",
  LIMIT_EXCEEDED: "rejected",
};
export const metaStatus = (s: string | undefined): TemplateStatus => STATUS_MAP[(s ?? "").toUpperCase()] ?? "pending";

/** Sends a draft (or a fixed rejected template) to Meta for review. */
export async function submitTemplate(u: SessionUser, id: string, ip: string | null) {
  assertTemplateManager(u);
  const t = await getTemplate(id);
  if (!t) throw notFound("Template not found.");
  if (!editable(t)) throw conflict("This template has already been submitted.");
  const w: TemplateWrite = { ...t };
  const { errors } = checkDraft(w);
  if (Object.keys(errors).length)
    throw badRequest("Please check the highlighted fields.", {
      fieldErrors: Object.fromEntries(Object.entries(errors).map(([k, v]) => [k, [v]])),
    });

  const creds = await waCredentials();
  if (!creds) throw conflict("WhatsApp isn't connected. Ask the Super Admin to connect it in WhatsApp → Settings.");

  try {
    let handle: string | undefined;
    if (t.headerType === "image") {
      const appId = getEnv().META_APP_ID;
      if (!appId) throw conflict("META_APP_ID is not set on the server; Meta needs it to receive the sample picture.");
      let sample: { name: string; mime: string; bytes: Buffer };
      if (t.headerImageMode === "static") {
        const img = await getImage(t.headerImageId!);
        if (!img) throw badRequest("The picture is missing. Upload it again.");
        sample = { name: img.fileName, mime: img.mime, bytes: img.bytes };
      } else {
        // A personalised picture: Meta reviews one rendered with example values.
        const d = await getDesign(t.designId!);
        const fields = Object.fromEntries(
          designFields((d?.layers ?? []) as DesignLayer[]).map((f) => [
            f,
            f.toLowerCase().includes("name") ? "Asha" : `Sample ${f}`,
          ]),
        );
        sample = { name: "sample.jpg", mime: "image/jpeg", bytes: await renderDesignById(t.designId!, fields) };
      }
      handle = await uploadSampleForTemplate(creds, appId, sample);
    }
    const components = toMetaComponents(w, handle);
    let status: TemplateStatus = "pending";
    let metaId = t.metaTemplateId;
    if (t.status === "rejected" && t.metaTemplateId) {
      await editTemplate(creds, t.metaTemplateId, { category: t.category, components });
    } else {
      const res = await createTemplate(creds, { name: t.name, language: t.language, category: t.category, components });
      metaId = res.id;
      status = metaStatus(res.status);
    }
    await updateTemplate(db, id, { status, metaTemplateId: metaId, rejectionReason: null, submitted: true });
    await writeAudit(db, {
      actorId: u.id,
      entityType: "wa_template",
      entityId: id,
      action: "submit",
      diff: { status: [t.status, status] },
      ip,
    });
    return { status };
  } catch (err) {
    if (err instanceof GraphError) {
      logger.warn("whatsapp template submit failed", { code: err.code, subcode: err.subcode, message: err.message });
      throw badRequest(
        err.code === 100 || err.status === 400
          ? `Meta didn't accept the template: ${err.message}`
          : explainGraphError(err),
      );
    }
    throw err;
  }
}

/** Pulls every template from WhatsApp Manager: statuses for ours, and ones made there. */
export async function syncTemplates(u: SessionUser, ip: string | null) {
  assertTemplateManager(u);
  const creds = await waCredentials();
  if (!creds) throw conflict("WhatsApp isn't connected.");
  let remote;
  try {
    remote = await listMetaTemplates(creds);
  } catch (err) {
    throw badRequest(explainGraphError(err));
  }
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const m of remote) {
    const parsed = fromMetaComponents(m.components ?? []);
    const category = m.category === "UTILITY" ? "UTILITY" : m.category === "MARKETING" ? "MARKETING" : null;
    if (!category || parsed.unsupportedHeader) {
      skipped++; // authentication templates, video / document headers: not sendable from the CRM
      continue;
    }
    const r = await upsertSyncedTemplate(db, {
      metaTemplateId: m.id,
      name: m.name,
      language: m.language,
      category,
      status: metaStatus(m.status),
      rejectionReason: m.rejected_reason && m.rejected_reason !== "NONE" ? m.rejected_reason : null,
      headerType: parsed.headerType,
      headerText: parsed.headerText,
      body: parsed.body,
      footer: parsed.footer,
      buttons: parsed.buttons,
    });
    if (r === "added") added++;
    else updated++;
  }
  await writeAudit(db, {
    actorId: u.id,
    entityType: "wa_template",
    action: "sync",
    diff: { added: [null, added], updated: [null, updated] },
    ip,
  });
  return { added, updated, skipped };
}

/** Webhook: message_template_status_update { event, message_template_id, reason }. */
export async function applyTemplateEvent(value: Record<string, unknown>): Promise<boolean> {
  const id = value.message_template_id != null ? String(value.message_template_id) : null;
  if (!id) return true;
  const reason = typeof value.reason === "string" && value.reason !== "NONE" ? value.reason : null;
  await setTemplateStatusByMetaId(db, id, metaStatus(String(value.event ?? "")), reason);
  return true;
}
