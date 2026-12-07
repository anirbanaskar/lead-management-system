import "server-only";
import { createHmac } from "node:crypto";
import { getEnv } from "@/lib/env";
import type { MetaFieldData } from "@/lib/integrations/meta/webhook-utils";

export { fieldDataToRecord, verifyMetaSignature, type MetaFieldData } from "@/lib/integrations/meta/webhook-utils";

/**
 * Minimal Graph API client for Lead Ads. Tokens never appear in logs or errors:
 * failures carry only Meta's error code and message.
 */

export class GraphError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: number,
    public readonly subcode?: number,
  ) {
    super(message);
    this.name = "GraphError";
  }
  /** Token expired / revoked / permission removed: retrying won't help until someone fixes it. */
  get isAuthProblem() {
    return this.code === 190 || this.code === 10 || this.code === 200 || (this.code ?? 0) === 102;
  }
}

export function metaConfigured(): boolean {
  const e = getEnv();
  return Boolean(e.META_APP_ID && e.META_APP_SECRET && e.META_VERIFY_TOKEN);
}

/** Graph API root for the configured version (or the mock in tests). */
export function graphBase() {
  const e = getEnv();
  return `${e.META_GRAPH_BASE_URL}/${e.META_GRAPH_VERSION}`;
}

/** appsecret_proof: required when "Require App Secret" is on, harmless otherwise. */
export function appSecretProof(token: string): string | null {
  const secret = getEnv().META_APP_SECRET;
  return secret ? createHmac("sha256", secret).update(token).digest("hex") : null;
}

async function call<T>(
  method: "GET" | "POST",
  path: string,
  token: string,
  params: Record<string, string> = {},
): Promise<T> {
  const url = new URL(/^https?:\/\//.test(path) ? path : `${graphBase()}/${path.replace(/^\//, "")}`);
  const all: Record<string, string> = { ...params, access_token: token };
  const p = appSecretProof(token);
  if (p) all.appsecret_proof = p;
  let body: URLSearchParams | undefined;
  if (method === "GET") for (const [k, v] of Object.entries(all)) url.searchParams.set(k, v);
  else body = new URLSearchParams(all);

  let res: Response;
  try {
    res = await fetch(url, { method, body, signal: AbortSignal.timeout(15_000), cache: "no-store" });
  } catch (err) {
    throw new GraphError(`Could not reach Facebook (${(err as Error).name})`, 0);
  }
  const json = (await res.json().catch(() => null)) as
    (T & { error?: { message?: string; code?: number; error_subcode?: number } }) | null;
  if (!res.ok || !json || json.error) {
    const e = json?.error;
    throw new GraphError(e?.message ?? `Facebook returned ${res.status}`, res.status, e?.code, e?.error_subcode);
  }
  return json;
}

interface Paged<T> {
  data: T[];
  paging?: { next?: string; cursors?: { after?: string } };
}

/** Follows `paging.next` up to `max` items. */
async function getAll<T>(path: string, token: string, params: Record<string, string>, max: number): Promise<T[]> {
  const out: T[] = [];
  let page = await call<Paged<T>>("GET", path, token, params);
  for (;;) {
    out.push(...page.data);
    if (out.length >= max || !page.paging?.next) break;
    page = await call<Paged<T>>("GET", page.paging.next, token);
  }
  return out.slice(0, max);
}

// ---------------------------------------------------------------------------

export interface MetaLead {
  id: string;
  created_time: string;
  field_data: MetaFieldData[];
  form_id?: string;
  ad_id?: string;
  ad_name?: string;
  adset_id?: string;
  adset_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  is_organic?: boolean;
  platform?: string;
}

const LEAD_FIELDS_FULL =
  "id,created_time,field_data,form_id,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,is_organic,platform";
const LEAD_FIELDS_BASIC = "id,created_time,field_data,form_id,ad_id,adset_id,campaign_id,is_organic,platform";

/** Ad / campaign names need ads permissions some setups don't grant: fall back to ids only. */
async function withNameFallback<T>(fn: (fields: string) => Promise<T>): Promise<T> {
  try {
    return await fn(LEAD_FIELDS_FULL);
  } catch (err) {
    if (err instanceof GraphError && (err.code === 100 || err.code === 200 || err.code === 10)) {
      return fn(LEAD_FIELDS_BASIC);
    }
    throw err;
  }
}

export function fetchLead(leadgenId: string, token: string): Promise<MetaLead> {
  return withNameFallback((fields) => call<MetaLead>("GET", encodeURIComponent(leadgenId), token, { fields }));
}

/** Leads of one form created after `sinceUnix` (for backfill). Meta keeps leads for 90 days. */
export function fetchFormLeads(formId: string, token: string, sinceUnix: number, max = 5000): Promise<MetaLead[]> {
  return withNameFallback((fields) =>
    getAll<MetaLead>(
      `${encodeURIComponent(formId)}/leads`,
      token,
      {
        fields,
        limit: "100",
        filtering: JSON.stringify([{ field: "time_created", operator: "GREATER_THAN", value: sinceUnix }]),
      },
      max,
    ),
  );
}

export interface MetaQuestion {
  key: string;
  label?: string;
  type?: string;
  options?: { key: string; value: string }[];
}

export interface MetaForm {
  id: string;
  name: string;
  status?: string;
  questions?: MetaQuestion[];
}

export function listPageForms(pageId: string, token: string): Promise<MetaForm[]> {
  return getAll<MetaForm>(
    `${encodeURIComponent(pageId)}/leadgen_forms`,
    token,
    { fields: "id,name,status,questions", limit: "100" },
    500,
  );
}

export function getForm(formId: string, token: string): Promise<MetaForm> {
  return call<MetaForm>("GET", encodeURIComponent(formId), token, { fields: "id,name,status,questions" });
}

export function getPage(pageId: string, token: string): Promise<{ id: string; name: string }> {
  return call("GET", encodeURIComponent(pageId), token, { fields: "id,name" });
}

/** Subscribes our app to the Page's `leadgen` webhook field. */
export async function subscribePage(pageId: string, token: string): Promise<boolean> {
  const r = await call<{ success?: boolean }>("POST", `${encodeURIComponent(pageId)}/subscribed_apps`, token, {
    subscribed_fields: "leadgen",
  });
  return r.success === true;
}

export async function isPageSubscribed(pageId: string, token: string): Promise<boolean> {
  const r = await call<Paged<{ id: string; subscribed_fields?: string[] }>>(
    "GET",
    `${encodeURIComponent(pageId)}/subscribed_apps`,
    token,
  );
  const appId = getEnv().META_APP_ID;
  return r.data.some((a) => (!appId || a.id === appId) && (a.subscribed_fields ?? []).includes("leadgen"));
}
