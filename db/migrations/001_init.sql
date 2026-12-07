-- 001_init.sql — Admissions Lead Management System, core schema
-- DRAFT FOR APPROVAL. Applied by `npm run migrate`, which records it in schema_migrations.
-- All timestamps are timestamptz (stored in UTC). Business-day logic runs in Asia/Kolkata in queries.

CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS pg_trgm;    -- fuzzy / partial search

-- ---------------------------------------------------------------------------
-- Helper functions
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Used by BEFORE DELETE (row) and BEFORE TRUNCATE (statement) triggers.
CREATE OR REPLACE FUNCTION forbid_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Deleting rows from "%" is not allowed', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- ---------------------------------------------------------------------------
-- Reference data (Super Admin managed; deactivated, never deleted)
-- ---------------------------------------------------------------------------

CREATE TABLE centres (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  city        text,
  address     text,
  phone       text,
  sort_order  int  NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX centres_name_uq ON centres (lower(name));

CREATE TABLE classes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  sort_order  int  NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX classes_name_uq ON classes (lower(name));

CREATE TABLE programs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  sort_order  int  NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX programs_name_uq ON programs (lower(name));

CREATE TABLE lead_sources (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  code        text UNIQUE,               -- stable key used by code: 'meta', 'google_ads', 'import', ...
  sort_order  int  NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX lead_sources_name_uq ON lead_sources (lower(name));

CREATE TABLE pipeline_stages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  code        text UNIQUE,               -- stable key for dashboard KPIs: 'new', 'counselling_done', 'admitted', ...
  kind        text NOT NULL DEFAULT 'open' CHECK (kind IN ('open', 'won', 'lost')),  -- = is_open / is_won / is_lost
  color       text NOT NULL DEFAULT '#64748b',
  sort_order  int  NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX pipeline_stages_name_uq ON pipeline_stages (lower(name));

CREATE TABLE call_statuses (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                text NOT NULL,
  code                text UNIQUE,       -- stable key for logic: 'not_reachable', 'fake', 'duplicate', 'admitted', ...
  color               text NOT NULL,
  category            text NOT NULL CHECK (category IN ('positive', 'neutral', 'not_connected', 'negative', 'invalid')),
  requires_follow_up  boolean NOT NULL DEFAULT false,
  is_terminal         boolean NOT NULL DEFAULT false,
  counts_as_connected boolean NOT NULL DEFAULT true,   -- drives connected_calls / connect rate
  maps_to_stage_id    uuid REFERENCES pipeline_stages (id),
  sort_order          int  NOT NULL DEFAULT 0,
  is_active           boolean NOT NULL DEFAULT true,
  created_by          uuid,              -- FK added after users exists
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT call_statuses_fu_not_terminal CHECK (NOT (requires_follow_up AND is_terminal))
);
CREATE UNIQUE INDEX call_statuses_name_uq ON call_statuses (lower(name));

-- ---------------------------------------------------------------------------
-- Users, scope, sessions
-- ---------------------------------------------------------------------------

CREATE TABLE users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  email           text NOT NULL CHECK (email = lower(email)),
  phone           text,
  password_hash   text NOT NULL,
  role            text NOT NULL CHECK (role IN ('super_admin', 'admin', 'caller')),
  is_active       boolean NOT NULL DEFAULT true,
  deactivated_at  timestamptz,
  deactivated_by  uuid REFERENCES users (id),
  last_login_at   timestamptz,
  created_by      uuid REFERENCES users (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (email);
-- Exactly one Super Admin can ever exist.
CREATE UNIQUE INDEX users_single_super_admin ON users ((true)) WHERE role = 'super_admin';

ALTER TABLE call_statuses
  ADD CONSTRAINT call_statuses_created_by_fk FOREIGN KEY (created_by) REFERENCES users (id);

-- Admin with no rows here = all centres. Caller must have at least one centre (enforced in app).
CREATE TABLE user_centres (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users (id),
  centre_id         uuid NOT NULL REFERENCES centres (id),
  last_assigned_at  timestamptz,          -- round-robin cursor for Callers within this centre
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, centre_id)
);
CREATE INDEX user_centres_centre_idx ON user_centres (centre_id, last_assigned_at NULLS FIRST);

CREATE TABLE sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash    text NOT NULL UNIQUE,     -- sha256(cookie token); the raw token is never stored
  user_id       uuid NOT NULL REFERENCES users (id),
  csrf_token    text NOT NULL,
  ip            inet,
  user_agent    text,
  expires_at    timestamptz NOT NULL,
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- ---------------------------------------------------------------------------
-- Integrations
-- ---------------------------------------------------------------------------

-- Several Facebook Pages are supported; each has its own long-lived Page token, encrypted at rest
-- (AES-256-GCM with APP_ENCRYPTION_KEY).
CREATE TABLE meta_pages (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id                 text NOT NULL UNIQUE,
  page_name               text,
  access_token_encrypted  text NOT NULL,
  token_expires_at        timestamptz,     -- NULL = never-expiring Page token
  is_subscribed           boolean NOT NULL DEFAULT false,  -- leadgen webhook subscription confirmed
  is_active               boolean NOT NULL DEFAULT true,
  last_verified_at        timestamptz,
  created_by              uuid REFERENCES users (id),
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE integration_forms (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform             text NOT NULL CHECK (platform IN ('meta', 'google_ads')),
  external_form_id     text NOT NULL,
  form_name            text,
  meta_page_id         uuid REFERENCES meta_pages (id),  -- Meta only
  google_key           text,             -- Google Ads webhook key for this form
  default_centre_id    uuid REFERENCES centres (id),
  default_program_id   uuid REFERENCES programs (id),
  default_class_id     uuid REFERENCES classes (id),
  default_source_id    uuid REFERENCES lead_sources (id),
  default_assignee_id  uuid REFERENCES users (id),
  field_mapping        jsonb NOT NULL DEFAULT '{}'::jsonb,  -- { "<platform field>": "<lead field | custom_fields.x>" }
  sample_payload       jsonb,
  is_active            boolean NOT NULL DEFAULT true,
  last_lead_at         timestamptz,
  last_backfill_at     timestamptz,
  created_by           uuid REFERENCES users (id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, external_form_id)
);

-- ---------------------------------------------------------------------------
-- Leads (never deleted)
-- ---------------------------------------------------------------------------

CREATE TABLE leads (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- basic
  full_name              text NOT NULL,
  phone                  text NOT NULL,   -- E.164, e.g. +919876543210
  alt_phone              text,
  email                  text,
  city                   text,
  state                  text,
  -- academic
  centre_id              uuid REFERENCES centres (id),
  class_id               uuid REFERENCES classes (id),
  program_id             uuid REFERENCES programs (id),
  school_name            text,
  board                  text,
  medium                 text,
  marks_percentage       numeric(5,2) CHECK (marks_percentage BETWEEN 0 AND 100),
  -- parent
  parent_name            text,
  parent_phone           text,
  -- source / attribution (first enquiry; later enquiries live in lead_intakes + lead_events)
  source_id              uuid NOT NULL REFERENCES lead_sources (id),
  integration_form_id    uuid REFERENCES integration_forms (id),
  external_lead_id       text,            -- Meta leadgen_id / Google lead_id
  campaign_id            text,
  campaign_name          text,
  adset_id               text,            -- Meta ad set / Google ad group
  adset_name             text,
  ad_id                  text,
  ad_name                text,
  form_name              text,
  utm_source             text,
  utm_medium             text,
  utm_campaign           text,
  utm_term               text,
  utm_content            text,
  landing_page           text,
  is_test                boolean NOT NULL DEFAULT false,
  -- ownership, stage, status
  assigned_to            uuid REFERENCES users (id),   -- NULL = Unassigned queue
  assigned_at            timestamptz,
  current_stage_id       uuid NOT NULL REFERENCES pipeline_stages (id),
  stage_changed_at       timestamptz NOT NULL DEFAULT now(),
  last_status_id         uuid REFERENCES call_statuses (id),
  last_remarks           text,
  priority               text NOT NULL DEFAULT 'warm' CHECK (priority IN ('hot', 'warm', 'cold')),
  is_closed              boolean NOT NULL DEFAULT false,  -- last status was terminal → out of calling queues
  closed_at              timestamptz,
  needs_attention_since  timestamptz DEFAULT now(),       -- set on create / re-enquiry, cleared on call log → "Unattended"
  -- follow-up
  next_follow_up_at      timestamptz,
  -- counters
  first_called_at        timestamptz,
  last_called_at         timestamptz,     -- any attempt
  last_contacted_at      timestamptz,     -- last connected call
  total_calls            int NOT NULL DEFAULT 0,
  connected_calls        int NOT NULL DEFAULT 0,
  consecutive_not_connected int NOT NULL DEFAULT 0,       -- drives the "mark Not Reachable" escalation
  enquiry_count          int NOT NULL DEFAULT 1,
  last_enquiry_at        timestamptz NOT NULL DEFAULT now(),
  -- admission
  admission_date         date,
  fee_amount             numeric(12,2),
  -- extras
  custom_fields          jsonb NOT NULL DEFAULT '{}'::jsonb,
  raw_payload            jsonb,
  created_by             uuid REFERENCES users (id),    -- NULL = integration / system
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX leads_phone_uq            ON leads (phone);
CREATE UNIQUE INDEX leads_source_external_uq  ON leads (source_id, external_lead_id) WHERE external_lead_id IS NOT NULL;
CREATE INDEX leads_assignee_followup_idx      ON leads (assigned_to, next_follow_up_at) WHERE NOT is_closed;
CREATE INDEX leads_assignee_attention_idx     ON leads (assigned_to, needs_attention_since) WHERE needs_attention_since IS NOT NULL;
CREATE INDEX leads_unassigned_idx             ON leads (created_at) WHERE assigned_to IS NULL;
CREATE INDEX leads_stage_idx                  ON leads (current_stage_id);
CREATE INDEX leads_last_status_idx            ON leads (last_status_id);
CREATE INDEX leads_centre_idx                 ON leads (centre_id);
CREATE INDEX leads_class_idx                  ON leads (class_id);
CREATE INDEX leads_program_idx                ON leads (program_id);
CREATE INDEX leads_source_idx                 ON leads (source_id);
CREATE INDEX leads_created_at_idx             ON leads (created_at);
CREATE INDEX leads_name_trgm                  ON leads USING gin (full_name gin_trgm_ops);
CREATE INDEX leads_email_trgm                 ON leads USING gin (email gin_trgm_ops);
CREATE INDEX leads_phone_trgm                 ON leads USING gin (phone gin_trgm_ops);  -- partial digit search

-- Every inbound submission (webhook, Meta, Google, import row, manual) — idempotency + raw log.
-- A duplicate phone still gets an intake row (outcome = 'reenquiry'), so retries never double-log.
CREATE TABLE lead_intakes (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel              text NOT NULL CHECK (channel IN ('meta', 'google_ads', 'webhook', 'import', 'manual')),
  external_id          text,             -- leadgen_id / Google lead_id / caller-supplied id
  integration_form_id  uuid REFERENCES integration_forms (id),
  lead_id              uuid REFERENCES leads (id),
  outcome              text NOT NULL DEFAULT 'pending'
                         CHECK (outcome IN ('pending', 'created', 'reenquiry', 'updated', 'invalid', 'error')),
  is_test              boolean NOT NULL DEFAULT false,
  attempts             int NOT NULL DEFAULT 0,
  error                text,
  payload              jsonb NOT NULL,
  received_at          timestamptz NOT NULL DEFAULT now(),
  processed_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX lead_intakes_external_uq ON lead_intakes (channel, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX lead_intakes_pending_idx ON lead_intakes (received_at) WHERE outcome = 'pending';
CREATE INDEX lead_intakes_lead_idx ON lead_intakes (lead_id);

-- ---------------------------------------------------------------------------
-- Activity
-- ---------------------------------------------------------------------------

CREATE TABLE calls (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_call_id           uuid UNIQUE,  -- idempotency key from browser / future Android app
  lead_id                  uuid NOT NULL REFERENCES leads (id),
  counsellor_id            uuid NOT NULL REFERENCES users (id),
  called_at                timestamptz NOT NULL,        -- tap time (or device call start)
  logged_at                timestamptz NOT NULL DEFAULT now(),
  status_id                uuid NOT NULL REFERENCES call_statuses (id),
  is_connected             boolean NOT NULL,            -- snapshot of status.counts_as_connected
  duration_seconds         int CHECK (duration_seconds >= 0),
  duration_is_approximate  boolean NOT NULL DEFAULT true,
  remarks                  text NOT NULL CHECK (char_length(btrim(remarks)) > 0),  -- min length 5 enforced by zod
  stage_before             uuid REFERENCES pipeline_stages (id),
  stage_after              uuid REFERENCES pipeline_stages (id),
  next_follow_up_at        timestamptz,
  follow_up_due_at         timestamptz,  -- the lead's pending follow-up this call answered (on-time metric)
  source_of_log            text NOT NULL DEFAULT 'manual' CHECK (source_of_log IN ('manual', 'device_calllog')),
  device_meta              jsonb,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX calls_called_at_counsellor_idx ON calls (called_at, counsellor_id);
CREATE INDEX calls_counsellor_called_at_idx ON calls (counsellor_id, called_at);
CREATE INDEX calls_lead_idx                 ON calls (lead_id, called_at DESC);
CREATE INDEX calls_status_idx               ON calls (status_id, called_at);

CREATE TABLE stage_history (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id        uuid NOT NULL REFERENCES leads (id),
  from_stage_id  uuid REFERENCES pipeline_stages (id),   -- NULL on lead creation
  to_stage_id    uuid NOT NULL REFERENCES pipeline_stages (id),
  changed_by     uuid REFERENCES users (id),             -- NULL = system
  call_id        uuid REFERENCES calls (id),
  reason         text NOT NULL CHECK (reason IN ('created', 'call', 'manual', 'bulk', 'import', 'reopen', 'system')),
  changed_at     timestamptz NOT NULL DEFAULT now(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stage_history_lead_idx     ON stage_history (lead_id, changed_at);
CREATE INDEX stage_history_to_stage_idx ON stage_history (to_stage_id, changed_at);

CREATE TABLE notes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id     uuid NOT NULL REFERENCES leads (id),
  author_id   uuid NOT NULL REFERENCES users (id),
  body        text NOT NULL CHECK (char_length(btrim(body)) > 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notes_lead_idx ON notes (lead_id, created_at);

CREATE TABLE assignment_history (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id       uuid NOT NULL REFERENCES leads (id),
  from_user_id  uuid REFERENCES users (id),
  to_user_id    uuid REFERENCES users (id),   -- NULL = moved to Unassigned
  assigned_by   uuid REFERENCES users (id),   -- NULL = system
  reason        text NOT NULL CHECK (reason IN ('auto_round_robin', 'auto_rule', 'form_default', 'manual', 'bulk', 'deactivation', 'import')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assignment_history_lead_idx ON assignment_history (lead_id, created_at);
CREATE INDEX assignment_history_to_idx   ON assignment_history (to_user_id, created_at);

-- Generic lead activity (created, re-enquiry, reopened, field edits, escalation suggestion, ...).
-- Phase 2 adds whatsapp_message as another timeline source.
CREATE TABLE lead_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id      uuid NOT NULL REFERENCES leads (id),
  type         text NOT NULL,      -- 'created' | 'reenquiry' | 'reopened' | 'updated' | 'escalation_suggested' | ...
  actor_id     uuid REFERENCES users (id),
  intake_id    uuid REFERENCES lead_intakes (id),
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lead_events_lead_idx ON lead_events (lead_id, occurred_at);
CREATE INDEX lead_events_type_idx ON lead_events (type, occurred_at);

-- Unified timeline: one shape for every activity type.
CREATE VIEW lead_timeline AS
  SELECT c.lead_id, 'call'::text AS activity_type, c.id AS activity_id, c.called_at AS occurred_at,
         c.counsellor_id AS actor_id,
         jsonb_build_object('status_id', c.status_id, 'remarks', c.remarks, 'is_connected', c.is_connected,
                            'duration_seconds', c.duration_seconds, 'duration_is_approximate', c.duration_is_approximate,
                            'stage_before', c.stage_before, 'stage_after', c.stage_after,
                            'next_follow_up_at', c.next_follow_up_at, 'source_of_log', c.source_of_log) AS data
    FROM calls c
  UNION ALL
  SELECT s.lead_id, 'stage_change', s.id, s.changed_at, s.changed_by,
         jsonb_build_object('from_stage_id', s.from_stage_id, 'to_stage_id', s.to_stage_id,
                            'reason', s.reason, 'call_id', s.call_id)
    FROM stage_history s
  UNION ALL
  SELECT n.lead_id, 'note', n.id, n.created_at, n.author_id, jsonb_build_object('body', n.body)
    FROM notes n
  UNION ALL
  SELECT a.lead_id, 'assignment', a.id, a.created_at, a.assigned_by,
         jsonb_build_object('from_user_id', a.from_user_id, 'to_user_id', a.to_user_id, 'reason', a.reason)
    FROM assignment_history a
  UNION ALL
  SELECT e.lead_id, e.type, e.id, e.occurred_at, e.actor_id, e.payload
    FROM lead_events e;

-- ---------------------------------------------------------------------------
-- Assignment rules (optional overrides of centre round-robin, by program and/or source)
-- ---------------------------------------------------------------------------

CREATE TABLE assignment_rules (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  centre_id   uuid REFERENCES centres (id),       -- NULL = any centre
  program_id  uuid REFERENCES programs (id),      -- NULL = any program
  source_id   uuid REFERENCES lead_sources (id),  -- NULL = any source
  priority    int NOT NULL DEFAULT 100,           -- lower wins
  is_active   boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE assignment_rule_members (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id           uuid NOT NULL REFERENCES assignment_rules (id),
  user_id           uuid NOT NULL REFERENCES users (id),
  last_assigned_at  timestamptz,                  -- round-robin cursor within the rule
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rule_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Notifications, audit, settings
-- ---------------------------------------------------------------------------

CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users (id),
  type        text NOT NULL CHECK (type IN ('lead_assigned', 'reenquiry', 'follow_up_due', 'system')),
  lead_id     uuid REFERENCES leads (id),
  title       text NOT NULL,
  body        text,
  dedupe_key  text UNIQUE,     -- e.g. 'fu:<lead_id>:<follow_up_at>' so a reminder fires once
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC) WHERE read_at IS NULL;

CREATE TABLE audit_log (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id     uuid REFERENCES users (id),   -- NULL = system / integration
  entity_type  text NOT NULL,
  entity_id    uuid,
  action       text NOT NULL,                -- 'create' | 'update' | 'assign' | 'deactivate' | 'login' | ...
  diff         jsonb,                        -- { field: [old, new] }
  ip           inet,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_entity_idx ON audit_log (entity_type, entity_id, created_at);
CREATE INDEX audit_log_actor_idx  ON audit_log (actor_id, created_at);

CREATE TABLE settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Google Sheets outbox
-- ---------------------------------------------------------------------------

CREATE TABLE sync_outbox (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq              bigint GENERATED ALWAYS AS IDENTITY UNIQUE,  -- preserves write order for append tabs
  entity_type      text NOT NULL CHECK (entity_type IN ('lead', 'call', 'stage_history', 'note', 'assignment', 'user')),
  entity_id        uuid NOT NULL,
  operation        text NOT NULL CHECK (operation IN ('upsert', 'append')),
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  attempts         int NOT NULL DEFAULT 0,
  last_error       text,
  next_attempt_at  timestamptz NOT NULL DEFAULT now(),
  processed_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sync_outbox_pending_idx ON sync_outbox (next_attempt_at, seq) WHERE status = 'pending';
CREATE INDEX sync_outbox_status_idx  ON sync_outbox (status);

-- lead_id (or user_id) → row number in its sheet tab, so upserts hit the right row.
CREATE TABLE sheet_row_map (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sheet_tab   text NOT NULL CHECK (sheet_tab IN ('Leads', 'Users')),
  entity_id   uuid NOT NULL,
  row_number  int  NOT NULL CHECK (row_number >= 2),   -- row 1 is the header
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sheet_tab, entity_id),
  UNIQUE (sheet_tab, row_number)
);

-- ---------------------------------------------------------------------------
-- CSV / XLSX imports (rows staged in the DB, processed in chunks)
-- ---------------------------------------------------------------------------

CREATE TABLE import_jobs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by      uuid NOT NULL REFERENCES users (id),
  file_name       text NOT NULL,
  file_type       text NOT NULL CHECK (file_type IN ('csv', 'xlsx')),
  sheet_name      text,
  status          text NOT NULL DEFAULT 'uploaded'
                    CHECK (status IN ('uploaded', 'mapped', 'running', 'completed', 'failed', 'cancelled')),
  headers         jsonb NOT NULL DEFAULT '[]'::jsonb,
  column_mapping  jsonb NOT NULL DEFAULT '{}'::jsonb,   -- { "<file column>": "<lead field>" }
  value_mapping   jsonb NOT NULL DEFAULT '{}'::jsonb,   -- unknown class/program text → id
  defaults        jsonb NOT NULL DEFAULT '{}'::jsonb,   -- centre_id, program_id, source_id, assignee_id
  duplicate_mode  text NOT NULL DEFAULT 'skip' CHECK (duplicate_mode IN ('skip', 'update')),
  total_rows      int NOT NULL DEFAULT 0,
  processed_rows  int NOT NULL DEFAULT 0,
  inserted_count  int NOT NULL DEFAULT 0,
  updated_count   int NOT NULL DEFAULT 0,
  skipped_count   int NOT NULL DEFAULT 0,
  failed_count    int NOT NULL DEFAULT 0,
  started_at      timestamptz,
  finished_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE import_job_rows (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id      uuid NOT NULL REFERENCES import_jobs (id),
  row_number  int  NOT NULL,
  raw         jsonb NOT NULL,
  outcome     text NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending', 'inserted', 'updated', 'skipped', 'failed')),
  lead_id     uuid REFERENCES leads (id),
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, row_number)
);
CREATE INDEX import_job_rows_pending_idx ON import_job_rows (job_id, row_number) WHERE outcome = 'pending';

-- ---------------------------------------------------------------------------
-- Rate limiting (DB-backed: works across processes, no Redis needed on Hostinger)
-- ---------------------------------------------------------------------------

CREATE TABLE rate_limits (
  key           text PRIMARY KEY,        -- e.g. 'login:ip:1.2.3.4', 'webhook:meta'
  window_start  timestamptz NOT NULL,
  hits          int NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- updated_at on every table that has the column
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables tb ON tb.table_name = c.table_name AND tb.table_schema = c.table_schema
    WHERE c.table_schema = 'public' AND c.column_name = 'updated_at' AND tb.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
                   t || '_set_updated_at', t);
  END LOOP;
END $$;

-- Nothing can delete (or truncate) leads, calls, stage history or the audit log.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['leads', 'calls', 'stage_history', 'audit_log']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete()',
                   t || '_no_truncate', t);
  END LOOP;
END $$;
