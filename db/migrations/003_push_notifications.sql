-- 003: installable app + push notifications.
--  * push_subscriptions: one row per browser/device that turned notifications on.
--  * notifications gains push-delivery columns, so every in-app notification is also pushed
--    (a small outbox: the scheduler sends rows with push_status = 'pending').
--  * new notification types for the scheduler's reminders.

CREATE TABLE push_subscriptions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users (id),
  session_id       uuid NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,  -- pushes stop when this session ends
  endpoint         text NOT NULL UNIQUE,
  p256dh           text NOT NULL,
  auth             text NOT NULL,
  user_agent       text,
  last_success_at  timestamptz,
  failure_count    integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions (user_id);
CREATE TRIGGER push_subscriptions_set_updated_at BEFORE UPDATE ON push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
  'lead_assigned', 'reenquiry', 'follow_up_due', 'follow_up_overdue', 'unattended', 'daily_digest', 'system'
));

ALTER TABLE notifications
  ADD COLUMN url          text,                                    -- where tapping the notification goes
  ADD COLUMN push_status  text NOT NULL DEFAULT 'pending'
                          CHECK (push_status IN ('pending', 'sent', 'skipped', 'failed')),
  ADD COLUMN pushed_at    timestamptz;

-- Rows written before this migration are history; don't push them now.
UPDATE notifications SET push_status = 'skipped';

CREATE INDEX notifications_push_pending_idx ON notifications (created_at) WHERE push_status = 'pending';

INSERT INTO settings (key, value) VALUES
  ('daily_digest_hour_ist', '9')            -- morning summary push; -1 turns it off
ON CONFLICT (key) DO NOTHING;
