/**
 * UTM tracking fields. Pure and client-safe.
 *
 * The URL parameter names (`utm_source` …) are used both on landing pages and in this app's own
 * filter URLs (/dashboard?utm_source=google, /leads?utm_source=google), and match the DB columns.
 * A filter value of "-" means "not set".
 */

export const UTM_PARAMS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;
export type UtmParam = (typeof UTM_PARAMS)[number];

export const UTM_LABEL: Record<UtmParam, string> = {
  utm_source: "UTM source",
  utm_medium: "UTM medium",
  utm_campaign: "UTM campaign",
  utm_term: "UTM term",
  utm_content: "UTM content",
};

/** The value that filters for leads without this UTM. */
export const UTM_NONE = "-";

export type UtmFilters = Partial<Record<UtmParam, string>>;

/** The UTM filters that are set, e.g. for a query string or a description. */
export const activeUtm = (f: UtmFilters): [UtmParam, string][] => UTM_PARAMS.filter((k) => f[k]).map((k) => [k, f[k]!]);

/** Human-readable filter descriptions: "UTM source “google”", "No UTM medium". */
export const describeUtm = (f: UtmFilters): string[] =>
  activeUtm(f).map(([k, v]) => (v === UTM_NONE ? `No ${UTM_LABEL[k]}` : `${UTM_LABEL[k]} “${v}”`));

/**
 * UTM parameters found in a URL's query string (a landing page / page URL a form sent).
 * Accepts URLs without a scheme ("example.com/?utm_source=x").
 */
export function utmFromUrl(url: string | null | undefined): Partial<Record<UtmParam, string>> {
  if (!url) return {};
  const q = url.indexOf("?");
  if (q < 0) return {};
  const query = url.slice(q + 1).split("#")[0];
  let sp: URLSearchParams;
  try {
    sp = new URLSearchParams(query);
  } catch {
    return {};
  }
  const out: Partial<Record<UtmParam, string>> = {};
  for (const k of UTM_PARAMS) {
    const v = sp.get(k)?.trim();
    if (v) out[k] = v.slice(0, 200);
  }
  return out;
}
