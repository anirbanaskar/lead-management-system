/**
 * Field mapping shared by every way a lead comes in: CSV/XLSX import, the website webhook,
 * Meta Lead Ads and Google Ads lead forms. Pure and client-safe (the mapping UIs import it).
 *
 * A mapping is { "<incoming field / column>": "<target>" }, where target is one of
 * MAPPING_TARGETS, "custom" (keep it in custom_fields under the incoming name) or "" (ignore).
 */

export const MAPPING_TARGETS = [
  { key: "fullName", label: "Full name", group: "Student" },
  { key: "firstName", label: "First name", group: "Student" },
  { key: "lastName", label: "Last name", group: "Student" },
  { key: "phone", label: "Phone", group: "Student" },
  { key: "altPhone", label: "Alternate phone", group: "Student" },
  { key: "email", label: "Email", group: "Student" },
  { key: "city", label: "City", group: "Student" },
  { key: "state", label: "State", group: "Student" },
  { key: "centre", label: "Centre", group: "Academic" },
  { key: "class", label: "Class", group: "Academic" },
  { key: "program", label: "Program", group: "Academic" },
  { key: "schoolName", label: "School", group: "Academic" },
  { key: "board", label: "Board", group: "Academic" },
  { key: "medium", label: "Medium", group: "Academic" },
  { key: "marksPercentage", label: "Marks %", group: "Academic" },
  { key: "parentName", label: "Parent name", group: "Parent" },
  { key: "parentPhone", label: "Parent phone", group: "Parent" },
  { key: "source", label: "Source", group: "Lead" },
  { key: "priority", label: "Priority", group: "Lead" },
  { key: "assignee", label: "Assigned to (Caller email or name)", group: "Lead", importOnly: true },
  { key: "remarks", label: "Remarks", group: "Lead" },
  { key: "externalId", label: "External / lead id", group: "Lead" },
  { key: "utmSource", label: "UTM source", group: "Tracking" },
  { key: "utmMedium", label: "UTM medium", group: "Tracking" },
  { key: "utmCampaign", label: "UTM campaign", group: "Tracking" },
  { key: "utmTerm", label: "UTM term", group: "Tracking" },
  { key: "utmContent", label: "UTM content", group: "Tracking" },
  { key: "landingPage", label: "Landing page", group: "Tracking" },
  { key: "campaignName", label: "Campaign name", group: "Tracking" },
  { key: "adsetName", label: "Ad set / ad group", group: "Tracking" },
  { key: "adName", label: "Ad name", group: "Tracking" },
] as const;

export type TargetKey = (typeof MAPPING_TARGETS)[number]["key"];
export type MappingTarget = TargetKey | "custom" | "";
export type FieldMapping = Record<string, MappingTarget>;

/** Targets that are looked up against a settings list (and can need a value mapping). */
export const REF_TARGETS = ["centre", "class", "program", "source"] as const;
export type RefTarget = (typeof REF_TARGETS)[number];
/** { class: { "<normalized answer>": "<class id>" | "" (= leave blank) }, ... } */
export type ValueMapping = Partial<Record<RefTarget, Record<string, string>>>;

const TARGET_KEYS = new Set<string>(MAPPING_TARGETS.map((t) => t.key));
export const isMappingTarget = (v: string): v is MappingTarget => v === "" || v === "custom" || TARGET_KEYS.has(v);
export const targetLabel = (t: MappingTarget) =>
  t === "" ? "Ignore" : t === "custom" ? "Keep as extra field" : (MAPPING_TARGETS.find((x) => x.key === t)?.label ?? t);

/** "Mobile No." → "mobileno". Used for header matching and answer → option matching. */
export const normKey = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]/g, "");

const SYNONYMS: Record<TargetKey, string[]> = {
  fullName: ["fullname", "name", "studentname", "candidatename", "yourname", "leadname", "student", "studentfullname"],
  firstName: ["firstname", "fname", "givenname"],
  lastName: ["lastname", "lname", "surname", "familyname"],
  phone: [
    "phone",
    "phonenumber",
    "mobile",
    "mobilenumber",
    "mobileno",
    "phoneno",
    "contact",
    "contactnumber",
    "contactno",
    "whatsapp",
    "whatsappnumber",
    "whatsappno",
    "studentmobile",
    "studentphone",
    "cellphone",
    "cell",
    "tel",
    "telephone",
  ],
  altPhone: ["alternatephone", "altphone", "alternatenumber", "alternatemobile", "secondaryphone", "othernumber"],
  email: ["email", "emailaddress", "emailid", "mail", "workemail", "studentemail"],
  city: ["city", "town", "location", "yourcity"],
  state: ["state", "region", "province"],
  centre: [
    "centre",
    "center",
    "branch",
    "campus",
    "centrename",
    "centername",
    "preferredcentre",
    "preferredcenter",
    "nearestcentre",
    "nearestcenter",
  ],
  class: ["class", "grade", "standard", "currentclass", "classstudying", "std", "studyingin", "presentclass"],
  program: ["program", "programme", "course", "exam", "targetexam", "interestedin", "coursename", "programname"],
  schoolName: ["school", "schoolname", "nameofschool"],
  board: ["board", "schoolboard"],
  medium: ["medium", "mediumofinstruction"],
  marksPercentage: ["marks", "percentage", "markspercentage", "score", "lastexammarks"],
  parentName: ["parentname", "fathername", "mothername", "guardianname", "parent", "parentsname"],
  parentPhone: [
    "parentphone",
    "parentmobile",
    "fatherphone",
    "fathermobile",
    "guardianphone",
    "parentnumber",
    "parentcontact",
  ],
  source: ["source", "leadsource"],
  priority: ["priority"],
  assignee: ["assignedto", "assignee", "caller", "counsellor", "counselor", "owner", "callername", "calleremail"],
  remarks: ["remarks", "notes", "note", "comment", "comments", "message", "query", "yourquery", "yourmessage"],
  externalId: ["externalid", "leadid", "id", "enquiryid", "submissionid"],
  utmSource: ["utmsource"],
  utmMedium: ["utmmedium"],
  utmCampaign: ["utmcampaign"],
  utmTerm: ["utmterm"],
  utmContent: ["utmcontent"],
  landingPage: ["landingpage", "pageurl", "url", "page", "sourceurl", "referrer"],
  campaignName: ["campaignname", "campaign"],
  adsetName: ["adsetname", "adset", "adgroup", "adgroupname"],
  adName: ["adname", "ad"],
};

const EXACT = new Map<string, TargetKey>();
for (const [target, words] of Object.entries(SYNONYMS) as [TargetKey, string[]][]) {
  for (const w of words) if (!EXACT.has(w)) EXACT.set(w, target);
}

/** Loose rules for question-style labels ("Which class are you in?"), tried after exact synonyms. */
const CONTAINS: [RegExp, TargetKey][] = [
  [/parent|father|mother|guardian/, "parentName"], // refined to parentPhone below
  [/whatsapp|mobile|phone|contact/, "phone"],
  [/email/, "email"],
  [/centre|center|branch|campus/, "centre"],
  [/class|grade|standard/, "class"],
  [/course|program|exam|stream/, "program"],
  [/school/, "schoolName"],
  [/city|town/, "city"],
  [/percent|marks/, "marksPercentage"],
  [/fullname|yourname|studentname/, "fullName"],
];

function guess(key: string, label?: string): MappingTarget {
  for (const raw of [key, label]) {
    if (!raw) continue;
    const n = normKey(raw);
    const exact = EXACT.get(n);
    if (exact) return exact;
  }
  for (const raw of [key, label]) {
    if (!raw) continue;
    const n = normKey(raw);
    for (const [re, target] of CONTAINS) {
      if (!re.test(n)) continue;
      if (target === "parentName" && /mobile|phone|contact|number|whatsapp/.test(n)) return "parentPhone";
      return target;
    }
  }
  return "custom";
}

/**
 * Suggest a mapping for incoming fields. Each target is used once (first match wins);
 * anything unrecognised is kept as an extra field rather than dropped.
 * `remembered` (e.g. the last import's mapping, keyed by normalized header) takes priority.
 */
export function autoDetectMapping(
  fields: { key: string; label?: string | null }[],
  remembered: Record<string, MappingTarget> = {},
): FieldMapping {
  const out: FieldMapping = {};
  const used = new Set<string>();
  // Remembered choices first, so a guess can't steal their target.
  for (const f of fields) {
    const r = remembered[normKey(f.key)];
    if (r !== undefined && isMappingTarget(r)) {
      out[f.key] = r;
      if (r && r !== "custom") used.add(r);
    }
  }
  for (const f of fields) {
    if (out[f.key] !== undefined) continue;
    const g = guess(f.key, f.label ?? undefined);
    if (g && g !== "custom" && used.has(g)) {
      out[f.key] = "custom";
    } else {
      out[f.key] = g;
      if (g && g !== "custom") used.add(g);
    }
  }
  return out;
}

export type MappedValues = Partial<Record<TargetKey, string>>;

/** Flattens a value from any source into trimmed text ("" for nothing). */
export function textOf(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join(", ");
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  if (typeof v === "object") return "";
  return String(v).replace(/\s+/g, " ").trim();
}

/** Apply a mapping to one incoming record. First non-empty value wins per target. */
export function applyMapping(
  record: Record<string, unknown>,
  mapping: FieldMapping,
): { values: MappedValues; custom: Record<string, string> } {
  const values: MappedValues = {};
  const custom: Record<string, string> = {};
  for (const [field, raw] of Object.entries(record)) {
    const target = mapping[field] ?? "custom";
    const text = textOf(raw);
    if (!text || target === "") continue;
    if (target === "custom") {
      custom[field] = text.slice(0, 1000);
    } else if (!values[target]) {
      values[target] = text;
    }
  }
  if (!values.fullName && (values.firstName || values.lastName)) {
    values.fullName = [values.firstName, values.lastName].filter(Boolean).join(" ");
  }
  return { values, custom };
}

// ---------------------------------------------------------------------------
// Matching answers to settings lists (class / program / centre / source)
// ---------------------------------------------------------------------------

export interface MatchOption {
  id: string;
  name: string;
  code?: string | null;
}

const digitsOf = (s: string) => s.replace(/\D/g, "");

/**
 * "class_10" / "10th" / "Class 10" → Class 10. Returns null when nothing (or more than one
 * option) matches, so the value is flagged for mapping instead of guessed.
 */
export function matchOption(text: string, options: MatchOption[], valueMap?: Record<string, string>): string | null {
  const n = normKey(text);
  if (!n) return null;
  if (valueMap && n in valueMap) return valueMap[n] || null;
  const exact = options.filter((o) => normKey(o.name) === n || (o.code && normKey(o.code) === n));
  if (exact.length === 1) return exact[0].id;
  // ID pasted directly (webhook senders sometimes do this).
  const byId = options.find((o) => o.id === text.trim());
  if (byId) return byId.id;

  const stripped = n.replace(/^(class|grade|std|standard)/, "").replace(/(st|nd|rd|th)$/, "");
  if (/^\d+$/.test(stripped)) {
    const byDigits = options.filter((o) => digitsOf(o.name) === stripped);
    if (byDigits.length === 1) return byDigits[0].id;
    if (byDigits.length > 1) return null; // "12th": Class 12 or 12th Pass? Ask, don't guess.
  }
  const prefix = options.filter((o) => {
    const on = normKey(o.name);
    return on.length >= 3 && n.length >= 3 && (on.startsWith(n) || n.startsWith(on));
  });
  if (prefix.length === 1) return prefix[0].id;
  if (prefix.length > 1) return null;
  // "north" → "Demo Centre — North": a distinctive word inside exactly one option.
  if (n.length >= 4) {
    const inside = options.filter((o) => normKey(o.name).includes(n));
    if (inside.length === 1) return inside[0].id;
  }
  return null;
}

/** Answers to a "Which centre?" style question are case-insensitively keyed in value maps. */
export const valueMapKey = normKey;

export const PRIORITY_WORDS: Record<string, "hot" | "warm" | "cold"> = {
  hot: "hot",
  high: "hot",
  warm: "warm",
  medium: "warm",
  normal: "warm",
  cold: "cold",
  low: "cold",
};

export function parseMarks(text: string | undefined): number | null {
  if (!text) return null;
  const n = Number(text.replace(/[%\s]/g, ""));
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Math.round(n * 100) / 100;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const looksLikeEmail = (s: string) => s.length <= 254 && EMAIL_RE.test(s);
