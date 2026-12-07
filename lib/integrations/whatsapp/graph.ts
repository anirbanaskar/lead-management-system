import "server-only";
import { appSecretProof, GraphError, graphBase } from "@/lib/integrations/meta/graph";

/**
 * WhatsApp Cloud API client (Graph API). The token travels in the Authorization header, never
 * in a URL, and errors carry only Meta's code / message — never the token.
 */

export { GraphError };

export interface WaCredentials {
  wabaId: string;
  phoneNumberId: string;
  token: string;
}

async function waCall<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  token: string,
  opts: { query?: Record<string, string>; json?: unknown } = {},
): Promise<T> {
  const url = new URL(`${graphBase()}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const proof = appSecretProof(token);
  if (proof) url.searchParams.set("appsecret_proof", proof);

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(opts.json !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
  } catch (err) {
    throw new GraphError(`Could not reach WhatsApp (${(err as Error).name})`, 0);
  }
  const json = (await res.json().catch(() => null)) as
    (T & { error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string } }) | null;
  if (!res.ok || !json || json.error) {
    const e = json?.error;
    throw new GraphError(
      e?.error_user_msg || e?.message || `WhatsApp returned ${res.status}`,
      res.status,
      e?.code,
      e?.error_subcode,
    );
  }
  return json;
}

export interface WaPhoneInfo {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  name_status?: string;
  messaging_limit_tier?: string;
}

/** The business phone number: display number, name, quality rating and messaging limit. */
export async function getPhoneNumber(c: WaCredentials): Promise<WaPhoneInfo> {
  try {
    return await waCall<WaPhoneInfo>("GET", encodeURIComponent(c.phoneNumberId), c.token, {
      query: { fields: "display_phone_number,verified_name,quality_rating,name_status,messaging_limit_tier" },
    });
  } catch (err) {
    // Older / newer API versions may not know every field: retry with the basics.
    if (err instanceof GraphError && err.code === 100) {
      return waCall<WaPhoneInfo>("GET", encodeURIComponent(c.phoneNumberId), c.token, {
        query: { fields: "display_phone_number,verified_name,quality_rating" },
      });
    }
    throw err;
  }
}

export interface WaBusinessAccount {
  id: string;
  name?: string;
  currency?: string;
  message_template_namespace?: string;
}

export function getBusinessAccount(c: WaCredentials): Promise<WaBusinessAccount> {
  return waCall<WaBusinessAccount>("GET", encodeURIComponent(c.wabaId), c.token, {
    query: { fields: "name,currency,message_template_namespace" },
  });
}

/** The phone number must belong to the business account (catches swapped / mistyped IDs). */
export async function listPhoneNumbers(c: WaCredentials): Promise<{ id: string; display_phone_number?: string }[]> {
  const res = await waCall<{ data: { id: string; display_phone_number?: string }[] }>(
    "GET",
    `${encodeURIComponent(c.wabaId)}/phone_numbers`,
    c.token,
    { query: { fields: "id,display_phone_number", limit: "100" } },
  );
  return res.data ?? [];
}

/** Subscribes our Meta app to the business account, so its webhooks reach us. Idempotent. */
export async function subscribeApp(c: WaCredentials): Promise<boolean> {
  const res = await waCall<{ success?: boolean }>("POST", `${encodeURIComponent(c.wabaId)}/subscribed_apps`, c.token);
  return res.success === true;
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export interface MetaTemplate {
  id: string;
  name: string;
  language: string;
  status: string; // APPROVED | PENDING | REJECTED | PAUSED | DISABLED | IN_APPEAL …
  category: string;
  rejected_reason?: string;
  components: { type?: string; format?: string; text?: string; buttons?: unknown[] }[];
}

/** Submits a template for review. Meta answers with its id and first status (usually PENDING). */
export function createTemplate(
  c: WaCredentials,
  t: { name: string; language: string; category: string; components: Record<string, unknown>[] },
): Promise<{ id: string; status?: string; category?: string }> {
  return waCall("POST", `${encodeURIComponent(c.wabaId)}/message_templates`, c.token, { json: t });
}

/** Resubmits an existing (e.g. rejected) template with new content. */
export function editTemplate(
  c: WaCredentials,
  metaTemplateId: string,
  t: { category: string; components: Record<string, unknown>[] },
): Promise<{ success?: boolean }> {
  return waCall("POST", encodeURIComponent(metaTemplateId), c.token, { json: t });
}

/** Every template on the business account (follows paging). */
export async function listTemplates(c: WaCredentials, max = 1000): Promise<MetaTemplate[]> {
  const out: MetaTemplate[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await waCall<{ data: MetaTemplate[]; paging?: { cursors?: { after?: string }; next?: string } }>(
      "GET",
      `${encodeURIComponent(c.wabaId)}/message_templates`,
      c.token,
      {
        query: {
          fields: "id,name,language,status,category,components,rejected_reason",
          limit: "100",
          ...(after ? { after } : {}),
        },
      },
    );
    out.push(...(page.data ?? []));
    after = page.paging?.cursors?.after;
    if (!page.paging?.next || !after || out.length >= max) break;
  }
  return out.slice(0, max);
}

/**
 * Uploads a sample image for template review (Resumable Upload API on the Meta app) and returns
 * the "header handle" Meta wants in the template's header example.
 */
export async function uploadSampleForTemplate(
  c: WaCredentials,
  appId: string,
  file: { name: string; mime: string; bytes: Buffer },
): Promise<string> {
  const session = await waCall<{ id: string }>("POST", `${encodeURIComponent(appId)}/uploads`, c.token, {
    query: { file_name: file.name, file_length: String(file.bytes.length), file_type: file.mime },
  });
  let res: Response;
  try {
    res = await fetch(`${graphBase()}/${session.id}`, {
      method: "POST",
      headers: { authorization: `OAuth ${c.token}`, file_offset: "0", "content-type": file.mime },
      body: new Uint8Array(file.bytes),
      signal: AbortSignal.timeout(60_000),
      cache: "no-store",
    });
  } catch (err) {
    throw new GraphError(`Could not upload the sample image (${(err as Error).name})`, 0);
  }
  const json = (await res.json().catch(() => null)) as {
    h?: string;
    error?: { message?: string; code?: number };
  } | null;
  if (!res.ok || !json?.h) {
    throw new GraphError(json?.error?.message ?? `Image upload failed (${res.status})`, res.status, json?.error?.code);
  }
  return json.h;
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/** Sends one template message. Returns Meta's message id (wamid). */
export async function sendTemplateMessage(
  c: WaCredentials,
  to: string,
  template: Record<string, unknown>,
): Promise<string> {
  const res = await waCall<{ messages?: { id: string }[] }>(
    "POST",
    `${encodeURIComponent(c.phoneNumberId)}/messages`,
    c.token,
    {
      json: {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: to.replace(/^\+/, ""),
        type: "template",
        template,
      },
    },
  );
  const id = res.messages?.[0]?.id;
  if (!id) throw new GraphError("WhatsApp accepted the request but returned no message id", 502);
  return id;
}

/** Sends free text (only inside the 24-hour window after the person last wrote). Returns the wamid. */
export async function sendTextMessage(c: WaCredentials, to: string, body: string): Promise<string> {
  const res = await waCall<{ messages?: { id: string }[] }>(
    "POST",
    `${encodeURIComponent(c.phoneNumberId)}/messages`,
    c.token,
    {
      json: {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: to.replace(/^\+/, ""),
        type: "text",
        text: { preview_url: false, body },
      },
    },
  );
  const id = res.messages?.[0]?.id;
  if (!id) throw new GraphError("WhatsApp accepted the request but returned no message id", 502);
  return id;
}

/** Shows the person blue ticks on their message (and everything before it). */
export async function markMessageRead(c: WaCredentials, wamid: string): Promise<void> {
  await waCall("POST", `${encodeURIComponent(c.phoneNumberId)}/messages`, c.token, {
    json: { messaging_product: "whatsapp", status: "read", message_id: wamid },
  });
}

/** Largest received file the CRM will pass through (WhatsApp's own limit is 100 MB for documents). */
export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

/**
 * Downloads a file someone sent (Meta keeps it about 30 days). Two steps: the media id gives a
 * short-lived URL, which is fetched with the same token. Returns null when Meta no longer has it.
 */
export async function downloadMedia(
  c: WaCredentials,
  mediaId: string,
): Promise<{ bytes: Buffer; mime: string } | null> {
  let info: { url?: string; mime_type?: string; file_size?: number };
  try {
    info = await waCall("GET", encodeURIComponent(mediaId), c.token);
  } catch (err) {
    if (err instanceof GraphError && (err.status === 404 || err.code === 100)) return null;
    throw err;
  }
  if (!info.url) return null;
  // The token goes with this request, so only ever to Meta's own hosts (or the configured Graph host, for tests).
  const host = new URL(info.url).hostname;
  const allowed =
    /(^|\.)(fbsbx|facebook|fbcdn|whatsapp)\.(com|net)$/.test(host) || host === new URL(graphBase()).hostname;
  if (!allowed) throw new GraphError("WhatsApp returned an unexpected file address.", 502);
  if (info.file_size && info.file_size > MAX_MEDIA_BYTES)
    throw new GraphError("The file is too large to open here.", 413);
  let res: Response;
  try {
    res = await fetch(info.url, {
      headers: { authorization: `Bearer ${c.token}` },
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
    });
  } catch (err) {
    throw new GraphError(`Could not reach WhatsApp (${(err as Error).name})`, 0);
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new GraphError(`WhatsApp returned ${res.status} for the file`, res.status);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_MEDIA_BYTES) throw new GraphError("The file is too large to open here.", 413);
  return { bytes, mime: info.mime_type ?? res.headers.get("content-type") ?? "application/octet-stream" };
}
