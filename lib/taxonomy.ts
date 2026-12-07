/**
 * Settings lists (centres, classes, programs, sources, stages, call statuses).
 * One definition drives the API validation, the SQL column whitelist and the settings UI.
 * Client-safe: no server imports.
 */

export const TAXONOMY_KINDS = ["centres", "classes", "programs", "sources", "stages", "call-statuses"] as const;
export type TaxonomyKind = (typeof TAXONOMY_KINDS)[number];

export const STATUS_CATEGORIES = ["positive", "neutral", "not_connected", "negative", "invalid"] as const;
export type StatusCategory = (typeof STATUS_CATEGORIES)[number];
export const STATUS_CATEGORY_LABEL: Record<StatusCategory, string> = {
  positive: "Positive",
  neutral: "Neutral",
  not_connected: "Not connected",
  negative: "Negative",
  invalid: "Invalid",
};

export const STAGE_KINDS = ["open", "won", "lost"] as const;
export type StageKind = (typeof STAGE_KINDS)[number];

export type FieldDef =
  | { key: string; column: string; label: string; type: "text"; required?: boolean; max?: number }
  | { key: string; column: string; label: string; type: "color" }
  | { key: string; column: string; label: string; type: "boolean"; hint?: string }
  | { key: string; column: string; label: string; type: "select"; options: readonly { value: string; label: string }[] }
  | { key: string; column: string; label: string; type: "stage-ref" };

/** "global" = Super Admin only. "taxonomy" = Super Admin, or Admins while the setting allows it. */
export type TaxonomyPermission = "global" | "taxonomy";

export interface TaxonomyDef {
  kind: TaxonomyKind;
  table: string;
  label: string;
  singular: string;
  description: string;
  permission: TaxonomyPermission;
  /** Table has a `code` column marking built-in (system) rows. */
  hasCode: boolean;
  fields: FieldDef[];
}

const name = (label = "Name"): FieldDef => ({
  key: "name",
  column: "name",
  label,
  type: "text",
  required: true,
  max: 120,
});

export const TAXONOMIES: Record<TaxonomyKind, TaxonomyDef> = {
  centres: {
    kind: "centres",
    table: "centres",
    hasCode: false,
    label: "Centres",
    singular: "centre",
    description: "Branches leads and users belong to.",
    permission: "global",
    fields: [
      name(),
      { key: "city", column: "city", label: "City", type: "text", max: 80 },
      { key: "address", column: "address", label: "Address", type: "text", max: 300 },
      { key: "phone", column: "phone", label: "Phone", type: "text", max: 30 },
    ],
  },
  classes: {
    kind: "classes",
    table: "classes",
    hasCode: false,
    label: "Classes",
    singular: "class",
    description: "Student's current class. The order here is the order in dropdowns.",
    permission: "global",
    fields: [name()],
  },
  programs: {
    kind: "programs",
    table: "programs",
    hasCode: false,
    label: "Programs",
    singular: "program",
    description: "Courses offered (JEE, NEET, Foundation …).",
    permission: "taxonomy",
    fields: [name()],
  },
  sources: {
    kind: "sources",
    table: "lead_sources",
    hasCode: true,
    label: "Lead sources",
    singular: "source",
    description: "Where a lead came from.",
    permission: "taxonomy",
    fields: [name()],
  },
  stages: {
    kind: "stages",
    table: "pipeline_stages",
    hasCode: true,
    label: "Pipeline stages",
    singular: "stage",
    description: "The admission funnel, in order.",
    permission: "global",
    fields: [
      name(),
      {
        key: "kind",
        column: "kind",
        label: "Type",
        type: "select",
        options: [
          { value: "open", label: "Open" },
          { value: "won", label: "Won (admitted)" },
          { value: "lost", label: "Lost" },
        ],
      },
      { key: "color", column: "color", label: "Colour", type: "color" },
    ],
  },
  "call-statuses": {
    kind: "call-statuses",
    table: "call_statuses",
    hasCode: true,
    label: "Call statuses",
    singular: "call status",
    description: "The outcomes a caller picks after every call.",
    permission: "taxonomy",
    fields: [
      name(),
      { key: "color", column: "color", label: "Colour", type: "color" },
      {
        key: "category",
        column: "category",
        label: "Category",
        type: "select",
        options: STATUS_CATEGORIES.map((c) => ({ value: c, label: STATUS_CATEGORY_LABEL[c] })),
      },
      {
        key: "requiresFollowUp",
        column: "requires_follow_up",
        label: "Needs a follow-up",
        type: "boolean",
        hint: "Caller must set the next follow-up date",
      },
      {
        key: "isTerminal",
        column: "is_terminal",
        label: "Closes the lead",
        type: "boolean",
        hint: "Lead leaves the calling queue",
      },
      {
        key: "countsAsConnected",
        column: "counts_as_connected",
        label: "Counts as connected",
        type: "boolean",
        hint: "Used for connect rate",
      },
      { key: "mapsToStageId", column: "maps_to_stage_id", label: "Moves lead to stage", type: "stage-ref" },
    ],
  },
};

export const isTaxonomyKind = (v: string): v is TaxonomyKind => (TAXONOMY_KINDS as readonly string[]).includes(v);

/** A row as the API returns it: common columns + each field by its key. */
export interface TaxonomyRow {
  id: string;
  code: string | null;
  isActive: boolean;
  sortOrder: number;
  [field: string]: unknown;
}
