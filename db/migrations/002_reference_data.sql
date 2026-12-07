-- 002_reference_data.sql — default classes, programs, sources, stages, call statuses, settings.
-- DRAFT FOR APPROVAL. Reference data lives in a migration so production gets it too;
-- `npm run seed` only adds the Super Admin and demo data.

INSERT INTO classes (name, sort_order) VALUES
  ('Class 6', 10), ('Class 7', 20), ('Class 8', 30), ('Class 9', 40), ('Class 10', 50),
  ('Class 11', 60), ('Class 12', 70), ('12th Pass / Dropper', 80);

INSERT INTO programs (name, sort_order) VALUES
  ('JEE (Main + Advanced)', 10), ('JEE Main', 20), ('NEET', 30), ('NTSE', 40),
  ('Foundation (6–10)', 50), ('Olympiads', 60), ('KVPY / IAT', 70), ('CUET', 80),
  ('Boards (CBSE / State)', 90), ('MHT-CET', 100), ('WBJEE', 110), ('Scholarship Test', 120);

INSERT INTO lead_sources (name, code, sort_order) VALUES
  ('Website',                  'website',          10),
  ('Meta Lead Form',           'meta',             20),
  ('Google Ads Lead Form',     'google_ads',       30),
  ('Walk-in',                  'walk_in',          40),
  ('Referral',                 'referral',         50),
  ('Education Fair / Seminar', 'fair',             60),
  ('School Activity',          'school_activity',  70),
  ('CSV/XLSX Import',          'import',           80),
  ('Scholarship Test',         'scholarship_test', 90);

INSERT INTO pipeline_stages (name, code, kind, color, sort_order) VALUES
  ('New',                    'new',                    'open', '#64748b', 10),
  ('Contacted',              'contacted',              'open', '#0ea5e9', 20),
  ('Interested',             'interested',             'open', '#6366f1', 30),
  ('Counselling Done',       'counselling_done',       'open', '#8b5cf6', 40),
  ('Campus Visit Scheduled', 'campus_visit_scheduled', 'open', '#a855f7', 50),
  ('Campus Visit Done',      'campus_visit_done',      'open', '#d946ef', 60),
  ('Application Submitted',  'application_submitted',  'open', '#f59e0b', 70),
  ('Fee Paid',               'fee_paid',               'open', '#84cc16', 80),
  ('Admitted',               'admitted',               'won',  '#16a34a', 90),
  ('Lost',                   'lost',                   'lost', '#dc2626', 100);

-- name, code, colour, category, requires_follow_up, is_terminal, counts_as_connected, maps_to stage code, sort
INSERT INTO call_statuses
  (name, code, color, category, requires_follow_up, is_terminal, counts_as_connected, maps_to_stage_id, sort_order)
SELECT v.name, v.code, v.color, v.category, v.fu, v.terminal, v.connected,
       (SELECT id FROM pipeline_stages WHERE code = v.stage), v.sort
FROM (VALUES
  -- Positive
  ('Interested',                       'interested',            '#22c55e', 'positive', true,  false, true,  'interested',             10),
  ('Very Interested / Hot',            'hot',                   '#15803d', 'positive', true,  false, true,  'interested',             20),
  ('Counselling Done',                 'counselling_done',      '#4ade80', 'positive', true,  false, true,  'counselling_done',       25),  -- PROPOSED addition (see plan, Q2)
  ('Demo Class Scheduled',             'demo_scheduled',        '#16a34a', 'positive', true,  false, true,  'counselling_done',       30),
  ('Campus / Centre Visit Scheduled',  'visit_scheduled',       '#10b981', 'positive', true,  false, true,  'campus_visit_scheduled', 40),
  ('Visited Centre',                   'visited',               '#059669', 'positive', true,  false, true,  'campus_visit_done',      50),
  ('Scholarship Test Registered',      'scholarship_registered','#34d399', 'positive', true,  false, true,  NULL,                     60),
  ('Application Form Filled',          'application_filled',    '#047857', 'positive', true,  false, true,  'application_submitted',  70),
  ('Fee Paid / Admitted',              'admitted',              '#166534', 'positive', false, true,  true,  'admitted',               80),
  -- Neutral
  ('Call Back Later',                  'call_back_later',       '#f59e0b', 'neutral',  true,  false, true,  NULL,                    110),
  ('Parent to Decide',                 'parent_to_decide',      '#f59e0b', 'neutral',  true,  false, true,  NULL,                    120),
  ('Will Visit Later',                 'will_visit_later',      '#fbbf24', 'neutral',  true,  false, true,  NULL,                    130),
  ('Exam Next Year / Next Batch',      'next_batch',            '#d97706', 'neutral',  true,  false, true,  NULL,                    140),
  ('Thinking / Comparing Institutes',  'comparing',             '#eab308', 'neutral',  true,  false, true,  NULL,                    150),
  ('Wants Online Only',                'wants_online',          '#ca8a04', 'neutral',  true,  false, true,  NULL,                    160),
  ('Wants Offline Only',               'wants_offline',         '#ca8a04', 'neutral',  true,  false, true,  NULL,                    170),
  ('Asked for Details on WhatsApp',    'whatsapp_details',      '#a16207', 'neutral',  true,  false, true,  NULL,                    180),
  -- Not connected
  ('Not Reachable',                    'not_reachable',         '#94a3b8', 'not_connected', true,  false, false, NULL,               210),
  ('Not Answered / Ringing',           'not_answered',          '#94a3b8', 'not_connected', true,  false, false, NULL,               220),
  ('Switched Off',                     'switched_off',          '#94a3b8', 'not_connected', true,  false, false, NULL,               230),
  ('Busy',                             'busy',                  '#94a3b8', 'not_connected', true,  false, false, NULL,               240),
  ('Not Reachable – Closed',           'not_reachable_closed',  '#64748b', 'not_connected', false, true,  false, 'lost',             250),  -- target of the N-attempts escalation (Q3)
  -- Negative
  ('Not Interested',                   'not_interested',        '#ef4444', 'negative', false, true,  true,  'lost',                  310),
  ('Can''t Afford / Fee Issue',        'fee_issue',             '#dc2626', 'negative', false, true,  true,  'lost',                  320),
  ('Hindi Medium',                     'hindi_medium',          '#dc2626', 'negative', false, true,  true,  'lost',                  330),
  ('Distance / Location Issue',        'distance',              '#b91c1c', 'negative', false, true,  true,  'lost',                  340),
  ('Already Joined Elsewhere',         'joined_elsewhere',      '#b91c1c', 'negative', false, true,  true,  'lost',                  350),
  ('Program Not Offered',              'program_not_offered',   '#991b1b', 'negative', false, true,  true,  'lost',                  360),
  ('Language Barrier',                 'language_barrier',      '#991b1b', 'negative', false, true,  true,  'lost',                  370),
  -- Invalid
  ('Fake Lead',                        'fake',                  '#7c3aed', 'invalid',  false, true,  false, 'lost',                  410),
  ('Wrong Number',                     'wrong_number',          '#6d28d9', 'invalid',  false, true,  false, 'lost',                  420),
  ('Duplicate',                        'duplicate',             '#5b21b6', 'invalid',  false, true,  false, 'lost',                  430),
  ('Invalid Number',                   'invalid_number',        '#4c1d95', 'invalid',  false, true,  false, 'lost',                  440)
) AS v(name, code, color, category, fu, terminal, connected, stage, sort);

INSERT INTO settings (key, value) VALUES
  ('unattended_sla_minutes',            '120'),
  ('not_connected_escalation_attempts', '6'),
  ('never_called_alert_hours',          '24'),
  ('follow_up_on_time_grace_minutes',   '60'),
  ('follow_up_reminder_minutes',        '30'),
  ('admins_can_manage_taxonomy',        'true'),   -- Admins may add statuses / sources / programs
  ('auto_stage_forward_only',           'true'),   -- status→stage mapping never moves a lead backwards (except to Lost / Admitted)
  ('reenquiry_no_reopen_status_codes',  '["admitted"]'),   -- junk leads (Fake, Duplicate, ...) DO reopen on re-enquiry
  ('import_last_mapping',               '{}');
