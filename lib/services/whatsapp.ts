import "server-only";
import { scopeFor, type Scope } from "@/lib/auth/roles";
import type { SessionUser } from "@/lib/auth/session";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db/pool";
import { writeAudit } from "@/lib/db/queries/audit";
import { countLeads, countOptedOutLeads } from "@/lib/db/queries/leads";
import { getUserById, getUserCentreIds } from "@/lib/db/queries/users";
import {
  getSegment,
  getWaAccount,
  insertSegment,
  insertSegmentMembers,
  listSegments,
  listWaAccess,
  patchWaAccount,
  setWaAccess,
  updateSegment,
  type WaSegmentRow,
} from "@/lib/db/queries/whatsapp";
import { withTransaction } from "@/lib/db/tx";
import { buildSegmentMembers, detectNameColumn, detectPhoneColumn } from "@/lib/domain/whatsapp";
import { getEnv } from "@/lib/env";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import {
  ImportFileError,
  MAX_IMPORT_BYTES,
  readCsv,
  readSheet,
  readWorkbookSheets,
  sheetSummaries,
  type SheetData,
} from "@/lib/import/read-file";
import {
  getBusinessAccount,
  getPhoneNumber,
  GraphError,
  listPhoneNumbers,
  subscribeApp,
  type WaCredentials,
} from "@/lib/integrations/whatsapp/graph";
import { logger } from "@/lib/logger";
import { leadFiltersSchema, type LeadFilters } from "@/lib/validation/leads";
import type { WaAccountInput } from "@/lib/validation/whatsapp";
import { loadManagedUser } from "@/lib/services/access";

// ---------------------------------------------------------------------------
// Who may use it
// ---------------------------------------------------------------------------

/** WhatsApp is on for the account and this user has been given access (Super Admin: always). */
export const canUseWhatsApp = (u: SessionUser) => u.waEnabled && u.waAccess;

export function assertWhatsApp(u: SessionUser): void {
  if (!u.waEnabled) throw forbidden("WhatsApp campaigns are switched off for this account.");
  if (!u.waAccess) throw forbidden("You don't have WhatsApp access. Ask your Admin.");
}

/** Default daily message limit for a Caller when access is first granted. */
export const DEFAULT_CALLER_DAILY_LIMIT = 500;

// ---------------------------------------------------------------------------
// Account settings (Super Admin)
// ---------------------------------------------------------------------------

export interface WaSettingsView {
  enabled: boolean;
  wabaId: string | null;
  phoneNumberId: string | null;
  hasToken: boolean;
  tokenLast4: string | null;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
  messagingLimit: string | null;
  nameStatus: string | null;
  wabaName: string | null;
  currency: string | null;
  webhooksSubscribed: boolean;
  lastCheckedAt: Date | null;
  lastError: string | null;
  costMarketing: number;
  costUtility: number;
  /** Everything the webhook needs from the server's env. */
  webhook: { url: string; verifyTokenSet: boolean; appSecretSet: boolean };
  connected: boolean;
}

export async function getWaSettings(): Promise<WaSettingsView> {
  const a = await getWaAccount();
  const env = getEnv();
  return {
    enabled: a.enabled,
    wabaId: a.wabaId,
    phoneNumberId: a.phoneNumberId,
    hasToken: Boolean(a.accessTokenEnc),
    tokenLast4: a.tokenLast4,
    displayPhoneNumber: a.displayPhoneNumber,
    verifiedName: a.verifiedName,
    qualityRating: a.qualityRating,
    messagingLimit: a.messagingLimit,
    nameStatus: a.nameStatus,
    wabaName: a.wabaName,
    currency: a.currency,
    webhooksSubscribed: a.webhooksSubscribed,
    lastCheckedAt: a.lastCheckedAt,
    lastError: a.lastError,
    costMarketing: a.costMarketing,
    costUtility: a.costUtility,
    webhook: {
      url: `${env.APP_URL}/api/integrations/whatsapp/webhook`,
      verifyTokenSet: Boolean(env.META_VERIFY_TOKEN),
      appSecretSet: Boolean(env.META_APP_SECRET),
    },
    connected: Boolean(a.displayPhoneNumber && a.accessTokenEnc && !a.lastError),
  };
}

/** Decrypted credentials, or null when not fully set up. Server-side only. */
export async function waCredentials(): Promise<WaCredentials | null> {
  const a = await getWaAccount();
  if (!a.wabaId || !a.phoneNumberId || !a.accessTokenEnc) return null;
  return { wabaId: a.wabaId, phoneNumberId: a.phoneNumberId, token: decryptSecret(a.accessTokenEnc) };
}

export async function saveWaSettings(user: SessionUser, input: WaAccountInput, ip: string | null) {
  const before = await getWaAccount();
  const credsChanged =
    (input.wabaId !== undefined && input.wabaId !== before.wabaId) ||
    (input.phoneNumberId !== undefined && input.phoneNumberId !== before.phoneNumberId) ||
    input.token !== undefined;

  if (input.enabled === true && !before.enabled) {
    if (credsChanged || !before.displayPhoneNumber || before.lastError) {
      throw conflict("Save the connection and run “Test connection” successfully before switching WhatsApp on.");
    }
  }

  await withTransaction(async (tx) => {
    await patchWaAccount(
      {
        wabaId: input.wabaId,
        phoneNumberId: input.phoneNumberId,
        accessTokenEnc: input.token ? encryptSecret(input.token) : undefined,
        tokenLast4: input.token ? input.token.slice(-4) : undefined,
        enabled: input.enabled,
        costMarketing: input.costMarketing,
        costUtility: input.costUtility,
        updatedBy: user.id,
        // New credentials must be tested again.
        ...(credsChanged
          ? {
              displayPhoneNumber: null,
              verifiedName: null,
              webhooksSubscribed: false,
              lastCheckedAt: null,
              lastError: null,
            }
          : {}),
      },
      tx,
    );
    await writeAudit(tx, {
      actorId: user.id,
      entityType: "whatsapp_account",
      action: input.enabled === undefined ? "update" : input.enabled ? "enable" : "disable",
      diff: {
        ...(input.wabaId !== undefined ? { wabaId: [before.wabaId, input.wabaId] } : {}),
        ...(input.phoneNumberId !== undefined ? { phoneNumberId: [before.phoneNumberId, input.phoneNumberId] } : {}),
        ...(input.token ? { token: ["…", "replaced"] } : {}),
        ...(input.enabled !== undefined ? { enabled: [before.enabled, input.enabled] } : {}),
        ...(input.costMarketing !== undefined ? { costMarketing: [before.costMarketing, input.costMarketing] } : {}),
        ...(input.costUtility !== undefined ? { costUtility: [before.costUtility, input.costUtility] } : {}),
      },
      ip,
    });
  });
  return getWaSettings();
}

/** Plain-language reason for a failed call to Meta. */
export function explainGraphError(err: unknown): string {
  if (!(err instanceof GraphError)) return "Could not reach WhatsApp. Try again in a minute.";
  if (err.status === 0) return err.message;
  if (err.code === 190)
    return "The access token is invalid or has expired. Create a permanent system-user token and paste it again.";
  if (err.code === 10 || err.code === 200 || err.code === 3)
    return "The token is missing permissions. Give the system user whatsapp_business_management and whatsapp_business_messaging, and assign it the WhatsApp account.";
  if (err.code === 100 || err.status === 404)
    return `Meta doesn't recognise one of the IDs (${err.message}). Copy the WhatsApp Business Account ID and Phone number ID from WhatsApp Manager → API Setup.`;
  if (err.code === 4 || err.code === 80007 || err.status === 429)
    return "Meta's rate limit was hit. Wait a few minutes and try again.";
  return `WhatsApp said: ${err.message}`;
}

/** Checks the credentials with Meta, records the number's details and subscribes our app's webhooks. */
export async function testWaConnection(user: SessionUser, ip: string | null): Promise<WaSettingsView> {
  const creds = await waCredentials();
  if (!creds) throw badRequest("Enter the WhatsApp Business Account ID, Phone number ID and access token first.");
  try {
    const [phone, waba, numbers] = await Promise.all([
      getPhoneNumber(creds),
      getBusinessAccount(creds),
      listPhoneNumbers(creds),
    ]);
    if (!numbers.some((n) => n.id === creds.phoneNumberId)) {
      throw badRequest(
        `Phone number ID ${creds.phoneNumberId} isn't in the business account “${waba.name ?? creds.wabaId}”. Check both IDs in WhatsApp Manager → API Setup.`,
      );
    }
    let subscribed = false;
    try {
      subscribed = await subscribeApp(creds);
    } catch (err) {
      logger.warn("whatsapp: subscribe app failed", { message: (err as Error).message });
    }
    await patchWaAccount({
      displayPhoneNumber: phone.display_phone_number ?? null,
      verifiedName: phone.verified_name ?? null,
      qualityRating: phone.quality_rating ?? null,
      messagingLimit: phone.messaging_limit_tier ?? null,
      nameStatus: phone.name_status ?? null,
      wabaName: waba.name ?? null,
      currency: waba.currency ?? null,
      webhooksSubscribed: subscribed,
      lastCheckedAt: new Date(),
      lastError: null,
    });
    await writeAudit(db, {
      actorId: user.id,
      entityType: "whatsapp_account",
      action: "test",
      diff: { ok: [null, true] },
      ip,
    });
  } catch (err) {
    const message =
      err instanceof Error && "status" in err && !(err instanceof GraphError) ? err.message : explainGraphError(err);
    await patchWaAccount({ lastError: message, lastCheckedAt: new Date() });
    if (err instanceof GraphError)
      logger.warn("whatsapp: connection test failed", { code: err.code, status: err.status });
    throw badRequest(message);
  }
  return getWaSettings();
}

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

export async function listAccess(actor: SessionUser) {
  assertCanGrant(actor);
  return listWaAccess(actor);
}

function assertCanGrant(actor: SessionUser) {
  if (actor.role === "super_admin") return;
  if (actor.role !== "admin") throw forbidden();
  assertWhatsApp(actor);
}

export async function changeAccess(
  actor: SessionUser,
  userId: string,
  input: { access: boolean; dailyLimit?: number | null },
  ip: string | null,
) {
  assertCanGrant(actor);
  const target = await loadManagedUser(actor, userId);
  if (actor.role === "admin" && target.role !== "caller")
    throw forbidden("Admins can give WhatsApp access to Callers only.");
  if (input.access && !target.isActive) throw badRequest(`${target.name} is deactivated.`);

  const dailyLimit =
    input.dailyLimit !== undefined ? input.dailyLimit : target.role === "caller" ? DEFAULT_CALLER_DAILY_LIMIT : null;

  await withTransaction(async (tx) => {
    const { before } = await setWaAccess(tx, userId, input.access, dailyLimit, actor.id);
    await writeAudit(tx, {
      actorId: actor.id,
      entityType: "user",
      entityId: userId,
      action: input.access ? (before.access ? "whatsapp_limit" : "whatsapp_grant") : "whatsapp_revoke",
      diff: { whatsappAccess: [before.access, input.access], whatsappDailyLimit: [before.dailyLimit, dailyLimit] },
      ip,
    });
  });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Segments
// ---------------------------------------------------------------------------

const FILTER_SKIP = new Set(["page", "pageSize", "sort", "dir"]);

/** Lead-list query string → the filters worth saving (no paging / sort, no empty values). */
export function cleanLeadQuery(query: string): Record<string, string> {
  const params = new URLSearchParams(query.replace(/^\?/, ""));
  const out: Record<string, string> = {};
  for (const [k, v] of params) if (!FILTER_SKIP.has(k) && v.trim() && k in leadFiltersSchema.shape) out[k] = v;
  return out;
}

export const leadFiltersFrom = (saved: Record<string, string>): LeadFilters => leadFiltersSchema.parse(saved);

export interface SegmentView extends WaSegmentRow {
  /** Lead-filter segments: counted live with the owner's scope. */
  liveCount?: number;
}

/**
 * A lead-filter segment means "the leads its creator could see with these filters", whoever looks
 * at it or sends to it (a Caller's "my open leads" stays that Caller's leads).
 */
export async function segmentOwnerScope(ownerId: string): Promise<Scope> {
  const owner = await getUserById(ownerId);
  if (!owner) throw notFound("The segment's owner no longer exists.");
  return scopeFor({ id: owner.id, role: owner.role, centreIds: await getUserCentreIds(owner.id) });
}

async function withLiveCounts(s: WaSegmentRow): Promise<SegmentView> {
  if (s.kind !== "lead_filter" || !s.leadFilters) return s;
  const f = leadFiltersFrom(s.leadFilters);
  const scope = await segmentOwnerScope(s.ownerId);
  const [n, out] = await Promise.all([countLeads(scope, f), countOptedOutLeads(scope, f)]);
  return { ...s, memberCount: n, matchedLeads: n, optedOut: out, liveCount: n };
}

export async function listSegmentViews(user: SessionUser, archived = false): Promise<SegmentView[]> {
  assertWhatsApp(user);
  const rows = await listSegments(user, { archived });
  return Promise.all(rows.map((s) => withLiveCounts(s)));
}

export async function getSegmentView(user: SessionUser, id: string): Promise<SegmentView> {
  assertWhatsApp(user);
  const s = await getSegment(user, id);
  if (!s) throw notFound("Segment not found.");
  return withLiveCounts(s);
}

async function readUpload(file: { name: string; bytes: Buffer }): Promise<SheetData> {
  if (file.bytes.length === 0) throw badRequest("The file is empty.");
  if (file.bytes.length > MAX_IMPORT_BYTES) throw badRequest("Files up to 10 MB can be uploaded. Split larger files.");
  const ext = file.name.toLowerCase().split(".").pop();
  if (ext === "xls") throw badRequest("Old .xls files aren't supported. Save as Excel Workbook (.xlsx) or CSV.");
  if (ext !== "csv" && ext !== "xlsx" && ext !== "txt") throw badRequest("Upload a .csv or .xlsx file.");
  try {
    if (ext === "xlsx") {
      const wb = await readWorkbookSheets(file.bytes);
      const sheet = sheetSummaries(wb).find((s) => s.rows > 0);
      if (!sheet) throw new ImportFileError("No sheet in this workbook has data.");
      return readSheet(wb, sheet.name);
    }
    return readCsv(file.bytes);
  } catch (err) {
    if (err instanceof ImportFileError) throw badRequest(err.message);
    throw err;
  }
}

export interface UploadPreview {
  fileName: string;
  headers: string[];
  sample: Record<string, string>[];
  rowCount: number;
  phoneColumn: string | null;
  nameColumn: string | null;
  /** With the detected / chosen phone column. */
  valid: number;
  invalid: number;
  duplicates: number;
}

/** Step 1 of an upload: columns, a sample and how many numbers are usable. Nothing is saved. */
export async function previewSegmentUpload(
  user: SessionUser,
  file: { name: string; bytes: Buffer },
  chosen: { phoneColumn?: string | null; nameColumn?: string | null } = {},
): Promise<UploadPreview> {
  assertWhatsApp(user);
  const data = await readUpload(file);
  const phoneColumn =
    chosen.phoneColumn && data.headers.includes(chosen.phoneColumn)
      ? chosen.phoneColumn
      : detectPhoneColumn(data.headers, data.rows.slice(0, 50));
  const nameColumn =
    chosen.nameColumn !== undefined
      ? chosen.nameColumn && data.headers.includes(chosen.nameColumn)
        ? chosen.nameColumn
        : null
      : detectNameColumn(data.headers, phoneColumn);
  const built = phoneColumn ? buildSegmentMembers(data.rows, data.rowNumbers, phoneColumn, nameColumn) : null;
  return {
    fileName: file.name,
    headers: data.headers,
    sample: data.rows.slice(0, 5),
    rowCount: data.rows.length,
    phoneColumn,
    nameColumn,
    valid: built?.members.length ?? 0,
    invalid: built?.invalid.length ?? data.rows.length,
    duplicates: built?.duplicates ?? 0,
  };
}

/** Step 2: save the segment with its members (linked to existing leads by phone). */
export async function createUploadSegment(
  user: SessionUser,
  file: { name: string; bytes: Buffer },
  input: { name: string; phoneColumn: string; nameColumn: string | null },
  ip: string | null,
): Promise<{ id: string }> {
  assertWhatsApp(user);
  const data = await readUpload(file);
  if (!data.headers.includes(input.phoneColumn)) throw badRequest("Pick the column that has the phone numbers.");
  const nameColumn = input.nameColumn && data.headers.includes(input.nameColumn) ? input.nameColumn : null;
  const { members, invalid, duplicates } = buildSegmentMembers(
    data.rows,
    data.rowNumbers,
    input.phoneColumn,
    nameColumn,
  );
  if (members.length === 0) throw badRequest("No valid phone numbers in that column.");

  const id = await withTransaction(async (tx) => {
    const segmentId = await insertSegment(tx, {
      name: input.name,
      kind: "upload",
      ownerId: user.id,
      fileName: file.name.slice(0, 200),
      columns: data.headers.filter((h) => h !== input.phoneColumn && h !== nameColumn),
      invalid,
      invalidCount: invalid.length,
      duplicateCount: duplicates,
    });
    await insertSegmentMembers(tx, segmentId, members);
    await writeAudit(tx, {
      actorId: user.id,
      entityType: "wa_segment",
      entityId: segmentId,
      action: "create",
      diff: { kind: [null, "upload"], members: [null, members.length], invalid: [null, invalid.length] },
      ip,
    });
    return segmentId;
  });
  return { id };
}

export async function createLeadFilterSegment(
  user: SessionUser,
  input: { name: string; query: string },
  ip: string | null,
): Promise<{ id: string; count: number }> {
  assertWhatsApp(user);
  const filters = cleanLeadQuery(input.query);
  const count = await countLeads(scopeFor(user), leadFiltersFrom(filters));
  if (count === 0) throw badRequest("No leads match these filters.");
  const id = await withTransaction(async (tx) => {
    const segmentId = await insertSegment(tx, {
      name: input.name,
      kind: "lead_filter",
      ownerId: user.id,
      leadFilters: filters,
    });
    await writeAudit(tx, {
      actorId: user.id,
      entityType: "wa_segment",
      entityId: segmentId,
      action: "create",
      diff: { kind: [null, "lead_filter"], filters: [null, filters] },
      ip,
    });
    return segmentId;
  });
  return { id, count };
}

export async function editSegment(
  user: SessionUser,
  id: string,
  patch: { name?: string; archived?: boolean },
  ip: string | null,
) {
  const s = await getSegmentView(user, id);
  if (user.role === "caller" && s.ownerId !== user.id) throw forbidden();
  await withTransaction(async (tx) => {
    await updateSegment(tx, id, patch);
    await writeAudit(tx, {
      actorId: user.id,
      entityType: "wa_segment",
      entityId: id,
      action: patch.archived === true ? "archive" : patch.archived === false ? "restore" : "update",
      diff: patch.name ? { name: [s.name, patch.name] } : null,
      ip,
    });
  });
  return { ok: true };
}
