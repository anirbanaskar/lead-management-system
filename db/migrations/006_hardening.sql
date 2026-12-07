-- Milestone 7: notification history page + housekeeping indexes.

-- Full history per user (the existing index only covers unread rows, for the bell's badge).
CREATE INDEX notifications_user_history_idx ON notifications (user_id, created_at DESC, id);

-- Purging old notifications every 6 hours scans by age.
CREATE INDEX notifications_created_idx ON notifications (created_at);

-- Purging expired rate-limit windows.
CREATE INDEX rate_limits_window_idx ON rate_limits (window_start);
