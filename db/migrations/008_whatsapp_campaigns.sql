-- Milestone 8b: WhatsApp templates, images, personalised image designs, campaigns and messages.

-- Uploaded pictures: base images for designs and static header images. JPEG / PNG, ≤ 5 MB.
CREATE TABLE wa_images (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name    text NOT NULL,
  mime         text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png')),
  width        int NOT NULL CHECK (width > 0),
  height       int NOT NULL CHECK (height > 0),
  size_bytes   int NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  bytes        bytea NOT NULL,
  uploaded_by  uuid NOT NULL REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- A personalised image: a base image plus text layers ("Hi {{name}}", "{{Course}} batch …").
CREATE TABLE wa_image_designs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  base_image_id  uuid NOT NULL REFERENCES wa_images (id),
  layers         jsonb NOT NULL DEFAULT '[]',
  created_by     uuid NOT NULL REFERENCES users (id),
  archived_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER wa_image_designs_set_updated_at BEFORE UPDATE ON wa_image_designs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Message templates (Meta must approve each one before it can be sent).
CREATE TABLE wa_templates (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL CHECK (name ~ '^[a-z0-9_]+$' AND char_length(name) <= 512),
  language          text NOT NULL,                 -- en, en_US, hi, bn …
  category          text NOT NULL CHECK (category IN ('MARKETING', 'UTILITY')),
  header_type       text NOT NULL DEFAULT 'none' CHECK (header_type IN ('none', 'text', 'image')),
  header_text       text,
  header_image_mode text CHECK (header_image_mode IN ('static', 'dynamic')),
  header_image_id   uuid REFERENCES wa_images (id),          -- static picture
  design_id         uuid REFERENCES wa_image_designs (id),   -- personalised picture
  body              text NOT NULL,
  footer            text,
  buttons           jsonb NOT NULL DEFAULT '[]',
  examples          jsonb NOT NULL DEFAULT '{}',             -- sample values Meta reviews: { body: [...], header: "…", url: "…" }
  meta_template_id  text UNIQUE,
  status            text NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'paused', 'disabled')),
  rejection_reason  text,
  imported          boolean NOT NULL DEFAULT false,          -- made in WhatsApp Manager, synced in
  created_by        uuid REFERENCES users (id),
  submitted_at      timestamptz,
  status_at         timestamptz,
  archived_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, language),
  CHECK (header_type <> 'image' OR header_image_mode IS NOT NULL OR imported),
  CHECK (header_image_mode IS DISTINCT FROM 'static' OR header_image_id IS NOT NULL),
  CHECK (header_image_mode IS DISTINCT FROM 'dynamic' OR design_id IS NOT NULL)
);
CREATE TRIGGER wa_templates_set_updated_at BEFORE UPDATE ON wa_templates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE wa_campaigns (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  owner_id        uuid NOT NULL REFERENCES users (id),
  segment_id      uuid NOT NULL REFERENCES wa_segments (id),
  template_id     uuid NOT NULL REFERENCES wa_templates (id),
  -- how each {{n}} is filled: { body: [{source, value}], header: {…}, url: {…} }
  mapping         jsonb NOT NULL DEFAULT '{}',
  status          text NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft', 'scheduled', 'sending', 'paused', 'done', 'cancelled')),
  scheduled_at    timestamptz,
  started_at      timestamptz,
  finished_at     timestamptz,
  paused_reason   text,
  cost_rate       numeric(8, 4),       -- ₹ per message, snapshot at launch
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wa_campaigns_owner_idx ON wa_campaigns (owner_id, created_at DESC);
CREATE INDEX wa_campaigns_due_idx ON wa_campaigns (scheduled_at) WHERE status = 'scheduled';
CREATE TRIGGER wa_campaigns_set_updated_at BEFORE UPDATE ON wa_campaigns
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- One row per recipient of a campaign. Never deleted (the send record and Meta's delivery report).
CREATE TABLE wa_messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id     uuid NOT NULL REFERENCES wa_campaigns (id),
  phone           text NOT NULL,             -- E.164
  name            text,
  lead_id         uuid REFERENCES leads (id),
  vars            jsonb NOT NULL DEFAULT '{}',   -- recipient fields used for variables and image text
  status          text NOT NULL DEFAULT 'queued'
                  CHECK (status IN ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'cancelled')),
  skip_reason     text,                      -- opted_out …
  wamid           text UNIQUE,
  error_code      int,
  error_text      text,
  attempts        int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz,
  delivered_at    timestamptz,
  read_at         timestamptz,
  failed_at       timestamptz,
  billable        boolean,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, phone)
);
CREATE INDEX wa_messages_due_idx ON wa_messages (next_attempt_at) WHERE status = 'queued';
CREATE INDEX wa_messages_campaign_status_idx ON wa_messages (campaign_id, status);
CREATE INDEX wa_messages_sent_idx ON wa_messages (sent_at) WHERE sent_at IS NOT NULL;
CREATE INDEX wa_messages_lead_idx ON wa_messages (lead_id, created_at DESC) WHERE lead_id IS NOT NULL;
CREATE TRIGGER wa_messages_set_updated_at BEFORE UPDATE ON wa_messages
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER wa_messages_no_delete BEFORE DELETE ON wa_messages
  FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER wa_messages_no_truncate BEFORE TRUNCATE ON wa_messages
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();
