-- Milestone 9: WhatsApp chat from the CRM (official Cloud API, one business number).

-- Pictures / documents / voice notes people send: Meta's media id (downloaded on demand through
-- the CRM, never stored) and whether we've sent the "read" receipt (blue ticks) for the message.
ALTER TABLE wa_inbound
  ADD COLUMN media_id         text,
  ADD COLUMN media_mime       text,
  ADD COLUMN media_name       text,
  ADD COLUMN read_receipt_at  timestamptz;

-- Messages staff send from a chat: free text inside the 24-hour window, a template outside it.
-- Never deleted (it is what the person received).
CREATE TABLE wa_chat_messages (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone          text NOT NULL,                         -- E.164
  lead_id        uuid REFERENCES leads (id),
  sent_by        uuid NOT NULL REFERENCES users (id),
  kind           text NOT NULL CHECK (kind IN ('text', 'template')),
  body           text NOT NULL,                         -- what the person sees (template filled in)
  template_id    uuid REFERENCES wa_templates (id),
  template_vars  jsonb,                                 -- { mapping, fields } for a template (header picture)
  status         text NOT NULL DEFAULT 'sending'
                 CHECK (status IN ('sending', 'sent', 'delivered', 'read', 'failed')),
  wamid          text UNIQUE,
  error_code     int,
  error_text     text,
  sent_at        timestamptz,
  delivered_at   timestamptz,
  read_at        timestamptz,
  failed_at      timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'text' OR template_id IS NOT NULL)
);
CREATE INDEX wa_chat_messages_phone_idx ON wa_chat_messages (phone, created_at DESC);
CREATE INDEX wa_chat_messages_lead_idx ON wa_chat_messages (lead_id, created_at DESC) WHERE lead_id IS NOT NULL;
CREATE INDEX wa_chat_messages_sender_idx ON wa_chat_messages (sent_by, created_at DESC);
CREATE TRIGGER wa_chat_messages_set_updated_at BEFORE UPDATE ON wa_chat_messages
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER wa_chat_messages_no_delete BEFORE DELETE ON wa_chat_messages
  FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER wa_chat_messages_no_truncate BEFORE TRUNCATE ON wa_chat_messages
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();

-- Up to when each person has read each chat (unread counts are per person).
CREATE TABLE wa_chat_reads (
  user_id     uuid NOT NULL REFERENCES users (id),
  phone       text NOT NULL,
  read_at     timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, phone)
);
CREATE TRIGGER wa_chat_reads_set_updated_at BEFORE UPDATE ON wa_chat_reads
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- "New WhatsApp message" alerts for the lead's owner.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
  'lead_assigned', 'reenquiry', 'follow_up_due', 'follow_up_overdue', 'unattended', 'daily_digest', 'system',
  'whatsapp_message'
));

-- Timeline: chat messages staff sent to the lead.
CREATE OR REPLACE VIEW lead_timeline AS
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
    FROM lead_events e
  UNION ALL
  SELECT m.lead_id, 'whatsapp_out', m.id, COALESCE(m.sent_at, m.failed_at, m.created_at), wc.owner_id,
         jsonb_build_object('campaign_id', wc.id, 'campaign_name', wc.name, 'template_name', t.name,
                            'status', m.status, 'error_text', m.error_text,
                            'delivered_at', m.delivered_at, 'read_at', m.read_at)
    FROM wa_messages m
    JOIN wa_campaigns wc ON wc.id = m.campaign_id
    JOIN wa_templates t ON t.id = wc.template_id
   WHERE m.lead_id IS NOT NULL AND m.status IN ('sent', 'delivered', 'read', 'failed')
  UNION ALL
  SELECT i.lead_id, 'whatsapp_in', i.id, i.received_at, NULL::uuid,
         jsonb_build_object('type', i.type, 'body', i.body, 'opt_intent', i.opt_intent,
                            'campaign_id', wc.id, 'campaign_name', wc.name, 'owner_id', wc.owner_id)
    FROM wa_inbound i
    LEFT JOIN wa_messages m ON m.id = i.message_id
    LEFT JOIN wa_campaigns wc ON wc.id = m.campaign_id
   WHERE i.lead_id IS NOT NULL
  UNION ALL
  SELECT cm.lead_id, 'whatsapp_chat', cm.id, cm.created_at, cm.sent_by,
         jsonb_build_object('kind', cm.kind, 'body', cm.body, 'status', cm.status, 'error_text', cm.error_text,
                            'phone', cm.phone)
    FROM wa_chat_messages cm
   WHERE cm.lead_id IS NOT NULL;
