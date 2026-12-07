-- Milestone 8a: WhatsApp campaigns — connection, access, segments, opt-outs, inbound replies.
-- (Templates, campaigns and per-recipient messages arrive in 008.)

-- The one connected WhatsApp Business number (Meta Cloud API).
CREATE TABLE wa_account (
  id                    text PRIMARY KEY DEFAULT 'main' CHECK (id = 'main'),
  enabled               boolean NOT NULL DEFAULT false,   -- Super Admin's on/off switch for the whole account
  waba_id               text,
  phone_number_id       text,
  access_token_enc      text,                             -- AES-GCM (APP_ENCRYPTION_KEY), never returned to the browser
  token_last4           text,
  -- what Meta reported at the last "Test connection" / webhook update
  display_phone_number  text,
  verified_name         text,
  quality_rating        text,                             -- GREEN | YELLOW | RED | UNKNOWN
  messaging_limit       text,                             -- e.g. TIER_250, TIER_1K, TIER_10K, TIER_UNLIMITED
  name_status           text,
  waba_name             text,
  currency              text,
  webhooks_subscribed   boolean NOT NULL DEFAULT false,
  last_checked_at       timestamptz,
  last_error            text,
  -- estimates shown before sending (₹ per delivered template message)
  cost_marketing        numeric(8, 4) NOT NULL DEFAULT 0.86,
  cost_utility          numeric(8, 4) NOT NULL DEFAULT 0.13,
  updated_by            uuid REFERENCES users (id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER wa_account_set_updated_at BEFORE UPDATE ON wa_account
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
INSERT INTO wa_account (id) VALUES ('main');

-- Who may use WhatsApp campaigns. The Super Admin always may; Admins are granted by the
-- Super Admin, Callers by an Admin of their centre. NULL daily limit = no limit.
ALTER TABLE users
  ADD COLUMN whatsapp_access      boolean NOT NULL DEFAULT false,
  ADD COLUMN whatsapp_daily_limit int CHECK (whatsapp_daily_limit IS NULL OR whatsapp_daily_limit >= 0),
  ADD COLUMN whatsapp_granted_by  uuid REFERENCES users (id),
  ADD COLUMN whatsapp_granted_at  timestamptz;

-- A list of recipients: an uploaded file (members stored) or saved lead-list filters (resolved at send time).
CREATE TABLE wa_segments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  kind           text NOT NULL CHECK (kind IN ('upload', 'lead_filter')),
  owner_id       uuid NOT NULL REFERENCES users (id),
  lead_filters   jsonb,                 -- kind = lead_filter: the lead list query (centre, program, stage …)
  file_name      text,
  columns        text[] NOT NULL DEFAULT '{}',   -- extra columns available as message variables
  member_count   int NOT NULL DEFAULT 0,
  matched_leads  int NOT NULL DEFAULT 0,
  invalid_count  int NOT NULL DEFAULT 0,
  duplicate_count int NOT NULL DEFAULT 0,
  invalid_rows   jsonb NOT NULL DEFAULT '[]',     -- first 500: { row, value, reason }
  archived_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'lead_filter') = (lead_filters IS NOT NULL))
);
CREATE INDEX wa_segments_owner_idx ON wa_segments (owner_id, created_at DESC);
CREATE TRIGGER wa_segments_set_updated_at BEFORE UPDATE ON wa_segments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE wa_segment_members (
  segment_id  uuid NOT NULL REFERENCES wa_segments (id),
  phone       text NOT NULL,            -- E.164
  name        text,
  data        jsonb NOT NULL DEFAULT '{}',   -- every uploaded column, for variables / image text
  lead_id     uuid REFERENCES leads (id),    -- matched by phone; uploads never create leads
  row_number  int,
  PRIMARY KEY (segment_id, phone)
);
CREATE INDEX wa_segment_members_lead_idx ON wa_segment_members (lead_id) WHERE lead_id IS NOT NULL;

-- Numbers that asked not to be messaged (STOP reply, stop button, or added by hand). Never sent to.
CREATE TABLE wa_optouts (
  phone       text PRIMARY KEY,         -- E.164
  reason      text NOT NULL CHECK (reason IN ('reply', 'button', 'manual')),
  note        text,
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Messages people sent to the business number (replies, button taps).
CREATE TABLE wa_inbound (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wamid         text NOT NULL UNIQUE,   -- Meta's message id (webhooks can repeat)
  phone         text NOT NULL,          -- E.164
  profile_name  text,
  lead_id       uuid REFERENCES leads (id),
  type          text NOT NULL,          -- text | button | interactive | image | …
  body          text,                   -- text, or the button title
  payload       text,                   -- quick-reply payload / button id
  context_wamid text,                   -- the campaign message this replies to, if any
  received_at   timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wa_inbound_phone_idx ON wa_inbound (phone, received_at DESC);
CREATE INDEX wa_inbound_context_idx ON wa_inbound (context_wamid) WHERE context_wamid IS NOT NULL;
CREATE INDEX wa_inbound_lead_idx ON wa_inbound (lead_id, received_at DESC) WHERE lead_id IS NOT NULL;

-- Every webhook change as received. Delivery statuses and template updates are applied from here
-- (so nothing is lost if one arrives before the row it updates exists).
CREATE TABLE wa_webhook_events (
  id            bigserial PRIMARY KEY,
  field         text NOT NULL,          -- messages | message_template_status_update | phone_number_quality_update …
  kind          text NOT NULL,          -- status | message | template | quality | other
  payload       jsonb NOT NULL,
  processed_at  timestamptz,
  received_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wa_webhook_events_pending_idx ON wa_webhook_events (kind, id) WHERE processed_at IS NULL;
CREATE INDEX wa_webhook_events_received_idx ON wa_webhook_events (received_at);
