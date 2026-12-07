-- Milestone 6: Google Sheets backup — sync state, lease lock and outbox housekeeping.

-- One row per sync target (only 'sheets' today). Holds the cross-process lease lock, health,
-- and the full-resync job, so the status page and every server process see the same thing.
CREATE TABLE sync_state (
  id                    text PRIMARY KEY CHECK (id IN ('sheets')),
  -- spreadsheet the Leads/Users row map belongs to; a different GOOGLE_SHEETS_SPREADSHEET_ID
  -- (or NULL on first run) triggers a full rebuild automatically
  spreadsheet_id        text,
  -- lease lock: whoever holds it until lock_until runs sync / resync
  lock_owner            text,
  lock_until            timestamptz,
  -- health
  last_run_at           timestamptz,
  last_success_at       timestamptz,
  last_error            text,
  last_error_at         timestamptz,
  consecutive_failures  int NOT NULL DEFAULT 0,
  paused_until          timestamptz,   -- set after a Google-side error (auth, sharing, quota, outage)
  -- full resync job
  resync_status         text NOT NULL DEFAULT 'idle'
                          CHECK (resync_status IN ('idle', 'queued', 'running', 'done', 'failed')),
  resync_requested_by   uuid REFERENCES users (id),
  resync_requested_at   timestamptz,
  resync_started_at     timestamptz,
  resync_finished_at    timestamptz,
  resync_progress       jsonb NOT NULL DEFAULT '{}'::jsonb,
  resync_error          text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER sync_state_set_updated_at BEFORE UPDATE ON sync_state
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO sync_state (id) VALUES ('sheets');

-- Done rows are purged after 30 days.
CREATE INDEX sync_outbox_done_idx ON sync_outbox (processed_at) WHERE status = 'done';
