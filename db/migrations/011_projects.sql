-- 011_projects.sql — Milestone 10a: many clients ("projects") on one install, one database.
--
-- * `projects`: one row per client. Existing data moves into a first project ("Main").
-- * Every client-data table gets `project_id` (defaults to the request's project, see app_project()).
-- * Row-level security on all of them: the app runs every statement as role `crm_app` with
--   `app.project_id` set for the transaction, so a query only ever sees and writes its own
--   project's rows — a forgotten filter returns nothing instead of another client's data.
--   `app.platform = 'on'` (sign-in, project list, background job loops) sees all projects.
-- * The Super Admin is the platform owner: users.project_id IS NULL, visible in every project.
-- * Not per project: sessions, rate_limits, push_subscriptions, schema_migrations.

CREATE TABLE projects (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  is_active   boolean NOT NULL DEFAULT true,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX projects_name_uq ON projects (lower(name));
CREATE TRIGGER projects_set_updated_at BEFORE UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO projects (name) VALUES ('Main');

-- The request's project (NULL when none is set). Used by column defaults and policies.
CREATE FUNCTION app_project() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.project_id', true), '')::uuid $$;
CREATE FUNCTION app_platform() RETURNS boolean
  LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('app.platform', true), '') = 'on' $$;

-- ---------------------------------------------------------------------------------------------
-- project_id on every client table, backfilled with the first project, then RLS.
DO $$
DECLARE
  home uuid := (SELECT id FROM projects LIMIT 1);
  t text;
  tables text[] := ARRAY[
    'centres', 'classes', 'programs', 'lead_sources', 'pipeline_stages', 'call_statuses',
    'user_centres', 'meta_pages', 'integration_forms', 'leads', 'lead_intakes', 'calls',
    'stage_history', 'notes', 'assignment_history', 'lead_events', 'assignment_rules',
    'assignment_rule_members', 'notifications', 'audit_log', 'settings', 'sync_outbox',
    'sheet_row_map', 'import_jobs', 'import_job_rows', 'sync_state',
    'wa_account', 'wa_segments', 'wa_segment_members', 'wa_optouts', 'wa_inbound',
    'wa_webhook_events', 'wa_images', 'wa_image_designs', 'wa_templates', 'wa_campaigns',
    'wa_messages', 'wa_chat_messages', 'wa_chat_reads'];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN project_id uuid REFERENCES projects (id)', t);
    EXECUTE format('UPDATE %I SET project_id = %L', t, home);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN project_id SET NOT NULL, ALTER COLUMN project_id SET DEFAULT app_project()', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY project_rows ON %I USING (project_id = app_project() OR app_platform())
         WITH CHECK (project_id = app_project() OR app_platform())', t);
  END LOOP;

  -- Users: the Super Admin (platform owner) has no project and is visible in every project.
  ALTER TABLE users ADD COLUMN project_id uuid REFERENCES projects (id);
  UPDATE users SET project_id = home WHERE role <> 'super_admin';
  ALTER TABLE users ALTER COLUMN project_id SET DEFAULT app_project();
  ALTER TABLE users ADD CONSTRAINT users_project_role_ck CHECK ((role = 'super_admin') = (project_id IS NULL));
  ALTER TABLE users ENABLE ROW LEVEL SECURITY;
  ALTER TABLE users FORCE ROW LEVEL SECURITY;
  CREATE POLICY project_rows ON users
    USING (project_id = app_project() OR project_id IS NULL OR app_platform())
    WITH CHECK (project_id = app_project() OR (project_id IS NULL AND role = 'super_admin') OR app_platform());
END $$;

-- Sessions remember which project the person is working in (the Super Admin can switch).
ALTER TABLE sessions ADD COLUMN project_id uuid REFERENCES projects (id);
UPDATE sessions s SET project_id = u.project_id FROM users u WHERE u.id = s.user_id;
UPDATE sessions s SET project_id = (SELECT id FROM projects LIMIT 1)
  FROM users u WHERE u.id = s.user_id AND u.role = 'super_admin';

-- ---------------------------------------------------------------------------------------------
-- Uniqueness becomes per project.
DROP INDEX centres_name_uq;         CREATE UNIQUE INDEX centres_name_uq ON centres (project_id, lower(name));
DROP INDEX classes_name_uq;         CREATE UNIQUE INDEX classes_name_uq ON classes (project_id, lower(name));
DROP INDEX programs_name_uq;        CREATE UNIQUE INDEX programs_name_uq ON programs (project_id, lower(name));
DROP INDEX lead_sources_name_uq;    CREATE UNIQUE INDEX lead_sources_name_uq ON lead_sources (project_id, lower(name));
DROP INDEX pipeline_stages_name_uq; CREATE UNIQUE INDEX pipeline_stages_name_uq ON pipeline_stages (project_id, lower(name));
DROP INDEX call_statuses_name_uq;   CREATE UNIQUE INDEX call_statuses_name_uq ON call_statuses (project_id, lower(name));

ALTER TABLE lead_sources    DROP CONSTRAINT lead_sources_code_key,    ADD CONSTRAINT lead_sources_code_key UNIQUE (project_id, code);
ALTER TABLE pipeline_stages DROP CONSTRAINT pipeline_stages_code_key, ADD CONSTRAINT pipeline_stages_code_key UNIQUE (project_id, code);
ALTER TABLE call_statuses   DROP CONSTRAINT call_statuses_code_key,   ADD CONSTRAINT call_statuses_code_key UNIQUE (project_id, code);

DROP INDEX users_email_uq;
CREATE UNIQUE INDEX users_email_uq ON users (project_id, email) NULLS NOT DISTINCT;
CREATE INDEX users_email_idx ON users (email);  -- sign-in looks the email up across projects

DROP INDEX leads_phone_uq;
CREATE UNIQUE INDEX leads_phone_uq ON leads (project_id, phone);

DROP INDEX lead_intakes_external_uq;
CREATE UNIQUE INDEX lead_intakes_external_uq ON lead_intakes (project_id, channel, external_id)
  WHERE external_id IS NOT NULL;

ALTER TABLE notifications DROP CONSTRAINT notifications_dedupe_key_key,
  ADD CONSTRAINT notifications_dedupe_key_key UNIQUE (project_id, dedupe_key);

ALTER TABLE settings DROP CONSTRAINT settings_pkey, ADD PRIMARY KEY (project_id, key);
ALTER TABLE sync_state DROP CONSTRAINT sync_state_pkey, ADD PRIMARY KEY (project_id, id);
ALTER TABLE wa_account DROP CONSTRAINT wa_account_pkey, ADD PRIMARY KEY (project_id);
-- A WhatsApp number belongs to one project (incoming messages are routed by it).
CREATE UNIQUE INDEX wa_account_phone_number_uq ON wa_account (phone_number_id) WHERE phone_number_id IS NOT NULL;

ALTER TABLE sheet_row_map
  DROP CONSTRAINT sheet_row_map_sheet_tab_entity_id_key,
  DROP CONSTRAINT sheet_row_map_sheet_tab_row_number_key,
  ADD CONSTRAINT sheet_row_map_sheet_tab_entity_id_key UNIQUE (project_id, sheet_tab, entity_id),
  ADD CONSTRAINT sheet_row_map_sheet_tab_row_number_key UNIQUE (project_id, sheet_tab, row_number);

ALTER TABLE wa_optouts DROP CONSTRAINT wa_optouts_pkey, ADD PRIMARY KEY (project_id, phone);
ALTER TABLE wa_chat_reads DROP CONSTRAINT wa_chat_reads_pkey, ADD PRIMARY KEY (project_id, user_id, phone);
ALTER TABLE wa_templates
  DROP CONSTRAINT wa_templates_name_language_key,
  DROP CONSTRAINT wa_templates_meta_template_id_key,
  ADD CONSTRAINT wa_templates_name_language_key UNIQUE (project_id, name, language),
  ADD CONSTRAINT wa_templates_meta_template_id_key UNIQUE (project_id, meta_template_id);

-- Indexes the per-project lists lean on.
CREATE INDEX leads_project_created_idx ON leads (project_id, created_at DESC);
CREATE INDEX calls_project_called_idx ON calls (project_id, called_at DESC);
CREATE INDEX notifications_project_idx ON notifications (project_id, user_id, created_at DESC);

-- The timeline view must apply the caller's row security, not its owner's.
ALTER VIEW lead_timeline SET (security_invoker = true);

-- ---------------------------------------------------------------------------------------------
-- Links stay inside a project. A foreign key only checks that the row exists, so without this a
-- request in one project could point a lead at another project's centre or caller by id. Every
-- link between project tables is checked: the row it points to must be in the same project
-- (links to users may also point to the Super Admin, who has no project).
CREATE FUNCTION check_same_project() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  i int := 0;
  col text;
  tbl text;
  val text;
  ok boolean;
BEGIN
  IF NEW.project_id IS NULL THEN RETURN NEW; END IF;
  WHILE i < TG_NARGS LOOP
    col := TG_ARGV[i];
    tbl := TG_ARGV[i + 1];
    i := i + 2;
    val := to_jsonb(NEW) ->> col;
    CONTINUE WHEN val IS NULL;
    IF TG_OP = 'UPDATE' AND val IS NOT DISTINCT FROM (to_jsonb(OLD) ->> col) THEN CONTINUE; END IF;
    IF tbl = 'users' THEN
      EXECUTE 'SELECT EXISTS (SELECT 1 FROM users WHERE id = $1::uuid AND (project_id = $2 OR project_id IS NULL))'
        INTO ok USING val, NEW.project_id;
    ELSE
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE id = $1::uuid AND project_id = $2)', tbl)
        INTO ok USING val, NEW.project_id;
    END IF;
    IF NOT ok THEN
      RAISE EXCEPTION 'cross-project link: %.% points to a % row of another project', TG_TABLE_NAME, col, tbl
        USING ERRCODE = '23503';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass::text AS tbl,
           array_agg(a.attname::text ORDER BY a.attname) AS cols,
           array_agg(c.confrelid::regclass::text ORDER BY a.attname) AS refs
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
     WHERE c.contype = 'f'
       AND array_length(c.conkey, 1) = 1
       AND c.confrelid::regclass::text NOT IN ('projects', 'sessions')
       AND c.conrelid::regclass::text NOT IN ('sessions', 'push_subscriptions')
       AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'project_id')
       AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.confrelid AND x.attname = 'project_id')
     GROUP BY c.conrelid
  LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF %s ON %I FOR EACH ROW EXECUTE FUNCTION check_same_project(%s)',
      r.tbl || '_same_project',
      (SELECT string_agg(DISTINCT quote_ident(x), ', ') FROM unnest(r.cols) x),
      r.tbl,
      (SELECT string_agg(quote_literal(r.cols[k]) || ', ' || quote_literal(r.refs[k]), ', ')
         FROM generate_subscripts(r.cols, 1) k));
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------
-- Reference data for a new project (same defaults the first install got in 002 / 007 / 005).
CREATE FUNCTION seed_project(p uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO classes (project_id, name, sort_order) VALUES
    (p, 'Class 6', 10), (p, 'Class 7', 20), (p, 'Class 8', 30), (p, 'Class 9', 40), (p, 'Class 10', 50),
    (p, 'Class 11', 60), (p, 'Class 12', 70), (p, '12th Pass / Dropper', 80);

  INSERT INTO programs (project_id, name, sort_order) VALUES
    (p, 'JEE (Main + Advanced)', 10), (p, 'JEE Main', 20), (p, 'NEET', 30), (p, 'NTSE', 40),
    (p, 'Foundation (6–10)', 50), (p, 'Olympiads', 60), (p, 'KVPY / IAT', 70), (p, 'CUET', 80),
    (p, 'Boards (CBSE / State)', 90), (p, 'MHT-CET', 100), (p, 'WBJEE', 110), (p, 'Scholarship Test', 120);

  INSERT INTO lead_sources (project_id, name, code, sort_order) VALUES
    (p, 'Website', 'website', 10), (p, 'Meta Lead Form', 'meta', 20),
    (p, 'Google Ads Lead Form', 'google_ads', 30), (p, 'Walk-in', 'walk_in', 40),
    (p, 'Referral', 'referral', 50), (p, 'Education Fair / Seminar', 'fair', 60),
    (p, 'School Activity', 'school_activity', 70), (p, 'CSV/XLSX Import', 'import', 80),
    (p, 'Scholarship Test', 'scholarship_test', 90);

  INSERT INTO pipeline_stages (project_id, name, code, kind, color, sort_order) VALUES
    (p, 'New', 'new', 'open', '#64748b', 10),
    (p, 'Contacted', 'contacted', 'open', '#0ea5e9', 20),
    (p, 'Interested', 'interested', 'open', '#6366f1', 30),
    (p, 'Counselling Done', 'counselling_done', 'open', '#8b5cf6', 40),
    (p, 'Campus Visit Scheduled', 'campus_visit_scheduled', 'open', '#a855f7', 50),
    (p, 'Campus Visit Done', 'campus_visit_done', 'open', '#d946ef', 60),
    (p, 'Application Submitted', 'application_submitted', 'open', '#f59e0b', 70),
    (p, 'Fee Paid', 'fee_paid', 'open', '#84cc16', 80),
    (p, 'Admitted', 'admitted', 'won', '#16a34a', 90),
    (p, 'Lost', 'lost', 'lost', '#dc2626', 100);

  INSERT INTO call_statuses
    (project_id, name, code, color, category, requires_follow_up, is_terminal, counts_as_connected, maps_to_stage_id, sort_order)
  SELECT p, v.name, v.code, v.color, v.category, v.fu, v.terminal, v.connected,
         (SELECT id FROM pipeline_stages WHERE project_id = p AND code = v.stage), v.sort
  FROM (VALUES
    ('Interested', 'interested', '#22c55e', 'positive', true, false, true, 'interested', 10),
    ('Very Interested / Hot', 'hot', '#15803d', 'positive', true, false, true, 'interested', 20),
    ('Counselling Done', 'counselling_done', '#4ade80', 'positive', true, false, true, 'counselling_done', 25),
    ('Demo Class Scheduled', 'demo_scheduled', '#16a34a', 'positive', true, false, true, 'counselling_done', 30),
    ('Campus / Centre Visit Scheduled', 'visit_scheduled', '#10b981', 'positive', true, false, true, 'campus_visit_scheduled', 40),
    ('Visited Centre', 'visited', '#059669', 'positive', true, false, true, 'campus_visit_done', 50),
    ('Scholarship Test Registered', 'scholarship_registered', '#34d399', 'positive', true, false, true, NULL, 60),
    ('Application Form Filled', 'application_filled', '#047857', 'positive', true, false, true, 'application_submitted', 70),
    ('Fee Paid / Admitted', 'admitted', '#166534', 'positive', false, true, true, 'admitted', 80),
    ('Call Back Later', 'call_back_later', '#f59e0b', 'neutral', true, false, true, NULL, 110),
    ('Parent to Decide', 'parent_to_decide', '#f59e0b', 'neutral', true, false, true, NULL, 120),
    ('Will Visit Later', 'will_visit_later', '#fbbf24', 'neutral', true, false, true, NULL, 130),
    ('Exam Next Year / Next Batch', 'next_batch', '#d97706', 'neutral', true, false, true, NULL, 140),
    ('Thinking / Comparing Institutes', 'comparing', '#eab308', 'neutral', true, false, true, NULL, 150),
    ('Wants Online Only', 'wants_online', '#ca8a04', 'neutral', true, false, true, NULL, 160),
    ('Wants Offline Only', 'wants_offline', '#ca8a04', 'neutral', true, false, true, NULL, 170),
    ('Asked for Details on WhatsApp', 'whatsapp_details', '#a16207', 'neutral', true, false, true, NULL, 180),
    ('Not Reachable', 'not_reachable', '#94a3b8', 'not_connected', true, false, false, NULL, 210),
    ('Not Answered / Ringing', 'not_answered', '#94a3b8', 'not_connected', true, false, false, NULL, 220),
    ('Switched Off', 'switched_off', '#94a3b8', 'not_connected', true, false, false, NULL, 230),
    ('Busy', 'busy', '#94a3b8', 'not_connected', true, false, false, NULL, 240),
    ('Not Reachable – Closed', 'not_reachable_closed', '#64748b', 'not_connected', false, true, false, 'lost', 250),
    ('Not Interested', 'not_interested', '#ef4444', 'negative', false, true, true, 'lost', 310),
    ('Can''t Afford / Fee Issue', 'fee_issue', '#dc2626', 'negative', false, true, true, 'lost', 320),
    ('Hindi Medium', 'hindi_medium', '#dc2626', 'negative', false, true, true, 'lost', 330),
    ('Distance / Location Issue', 'distance', '#b91c1c', 'negative', false, true, true, 'lost', 340),
    ('Already Joined Elsewhere', 'joined_elsewhere', '#b91c1c', 'negative', false, true, true, 'lost', 350),
    ('Program Not Offered', 'program_not_offered', '#991b1b', 'negative', false, true, true, 'lost', 360),
    ('Language Barrier', 'language_barrier', '#991b1b', 'negative', false, true, true, 'lost', 370),
    ('Fake Lead', 'fake', '#7c3aed', 'invalid', false, true, false, 'lost', 410),
    ('Wrong Number', 'wrong_number', '#6d28d9', 'invalid', false, true, false, 'lost', 420),
    ('Duplicate', 'duplicate', '#5b21b6', 'invalid', false, true, false, 'lost', 430),
    ('Invalid Number', 'invalid_number', '#4c1d95', 'invalid', false, true, false, 'lost', 440)
  ) AS v(name, code, color, category, fu, terminal, connected, stage, sort);

  INSERT INTO wa_account (project_id, id) VALUES (p, 'main');
  INSERT INTO sync_state (project_id, id) VALUES (p, 'sheets');
END $$;

-- ---------------------------------------------------------------------------------------------
-- The role the app runs every statement as (SET LOCAL ROLE crm_app). It can't bypass row
-- security, can't change the schema, and can't TRUNCATE. Migrations keep running as the owner.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_app') THEN
    CREATE ROLE crm_app NOLOGIN NOBYPASSRLS;
  END IF;
  -- PostgreSQL 16+: membership must allow SET ROLE explicitly.
  IF current_setting('server_version_num')::int >= 160000 THEN
    EXECUTE format('GRANT crm_app TO %I WITH SET TRUE', current_user);
  ELSE
    EXECUTE format('GRANT crm_app TO %I', current_user);
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO crm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO crm_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO crm_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO crm_app;
REVOKE ALL ON schema_migrations FROM crm_app;
-- Tables, sequences and functions added by later migrations get the same grants.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO crm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO crm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO crm_app;
