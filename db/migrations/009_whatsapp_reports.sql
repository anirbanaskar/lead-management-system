-- Milestone 8c: WhatsApp reports — replies tied to campaign messages, WhatsApp on the lead timeline.

-- Which campaign message a reply answers: the one it quotes (button taps, swipe-replies), otherwise
-- the latest campaign message sent to that number in the 7 days before. NULL = not a campaign reply.
ALTER TABLE wa_inbound ADD COLUMN message_id uuid REFERENCES wa_messages (id);
-- 'out' = this message opted the number out (STOP, "Stop promotions"); 'in' = START.
ALTER TABLE wa_inbound ADD COLUMN opt_intent text CHECK (opt_intent IN ('out', 'in'));
CREATE INDEX wa_inbound_message_idx ON wa_inbound (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX wa_inbound_received_idx ON wa_inbound (received_at DESC);
CREATE INDEX wa_messages_phone_sent_idx ON wa_messages (phone, sent_at DESC) WHERE sent_at IS NOT NULL;

UPDATE wa_inbound i
   SET message_id = COALESCE(
         (SELECT m.id FROM wa_messages m WHERE m.wamid = i.context_wamid),
         (SELECT m.id FROM wa_messages m
           WHERE m.phone = i.phone AND m.sent_at <= i.received_at AND m.sent_at > i.received_at - interval '7 days'
           ORDER BY m.sent_at DESC LIMIT 1))
 WHERE i.message_id IS NULL;

-- Unified timeline, now with campaign messages sent to the lead and the lead's WhatsApp messages.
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
   WHERE i.lead_id IS NOT NULL;
