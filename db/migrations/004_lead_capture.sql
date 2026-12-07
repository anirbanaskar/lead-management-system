-- 004_lead_capture.sql — Milestone 4: imports, generic webhook, Meta Lead Ads, Google Ads lead forms.
-- Only adds columns / constraints / indexes; nothing is dropped or deleted.

-- Intake outcomes: 'test' = a platform test lead (recorded, never put in a calling queue);
-- 'skipped' = a duplicate the import was told to skip.
ALTER TABLE lead_intakes DROP CONSTRAINT IF EXISTS lead_intakes_outcome_check;
ALTER TABLE lead_intakes ADD CONSTRAINT lead_intakes_outcome_check
  CHECK (outcome IN ('pending', 'created', 'reenquiry', 'updated', 'invalid', 'error', 'test', 'skipped'));

-- Retries for intakes that failed (Graph API down, DB hiccup): next attempt time with back-off.
ALTER TABLE lead_intakes ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz;
CREATE INDEX IF NOT EXISTS lead_intakes_retry_idx ON lead_intakes (next_attempt_at)
  WHERE outcome IN ('pending', 'error');
CREATE INDEX IF NOT EXISTS lead_intakes_form_idx ON lead_intakes (integration_form_id, received_at DESC);
CREATE INDEX IF NOT EXISTS lead_intakes_channel_idx ON lead_intakes (channel, received_at DESC);

-- Integration forms: per-form answer → class/program/centre mapping, test-lead tracking,
-- and the Google webhook key (looked up on every Google call; one key may serve several forms).
ALTER TABLE integration_forms ADD COLUMN IF NOT EXISTS value_mapping jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE integration_forms ADD COLUMN IF NOT EXISTS last_test_at timestamptz;
ALTER TABLE integration_forms ADD COLUMN IF NOT EXISTS lead_count int NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS integration_forms_google_key_idx ON integration_forms (google_key)
  WHERE google_key IS NOT NULL;

-- Imports: who was told about the new leads (one summary notification per Caller at the end).
ALTER TABLE import_jobs ADD COLUMN IF NOT EXISTS notified_at timestamptz;
ALTER TABLE import_jobs ADD COLUMN IF NOT EXISTS error text;
CREATE INDEX IF NOT EXISTS import_jobs_created_idx ON import_jobs (created_at DESC);

-- Remembered column mapping for the next import (header text → lead field).
INSERT INTO settings (key, value) VALUES ('import_last_mapping', '{}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- A closed lead reopened because the student enquired again.
ALTER TABLE stage_history DROP CONSTRAINT IF EXISTS stage_history_reason_check;
ALTER TABLE stage_history ADD CONSTRAINT stage_history_reason_check
  CHECK (reason IN ('created', 'call', 'manual', 'bulk', 'import', 'reopen', 'reenquiry', 'system'));
