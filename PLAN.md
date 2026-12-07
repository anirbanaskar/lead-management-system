# Admissions CRM: Implementation Plan (for approval)

Status: **approved — Milestones 1–9 done (8 = WhatsApp campaigns: 8a, 8b, 8c; 9 = WhatsApp chat).**

**Hosting change (2026-12-01):** DigitalOcean Droplet instead of Hostinger — always-on Node process (the in-process scheduler runs reliably, no request time limits), Caddy for HTTPS, systemd, single instance, Neon unchanged. Milestone 7 writes the Droplet deploy guide.

**Milestone 7 (done):** migration `006_hardening.sql` (notification history + purge indexes). Exports: `GET /api/leads/export` (filters or hand-picked ids, scoped) and `GET /api/calls/export`, CSV/XLSX streamed in 1,000-row chunks with the Sheets-backup columns, 50,000-row cap, 20 per user per 10 min, audit-logged. Calls report `/calls` + `GET /api/calls` (Admins; default last 7 IST days). Notification history `/notifications` (cursor paging), "See all" in the bell, purge read > 90 d / unread > 180 d and expired rate-limit rows. Hardening: CSP + COOP headers, 1 MB body cap on public routes (`route({ maxBodyBytes })`), `tests/api-security.test.ts` (route access rules), `tests/outbox-processor.test.ts`, `tests/exports.test.ts`. Deploy kit in `deploy/` (setup script, release-folder deploy with health check + automatic rollback, upload-from-Mac, sandboxed systemd unit, Caddyfile); `ENV_FILE` for CLI scripts, `npm run env:check`, `scripts/with-env.mjs` (next build workers reject `--env-file`).

**Milestone 6 (done):** migration `005_sheets_sync.sql` (`sync_state`: cross-process lease lock, health, pause-after-error, full-resync job; index for purging done outbox rows). `lib/integrations/sheets/` (tab layout, error classification, client on the official `@googleapis/sheets` + `google-auth-library` JWT), `lib/db/queries/sheets.ts`, `lib/services/sheets-sync.ts`. Leads/Users upserts re-read the current row and verify the Lead ID cell before overwriting; Calls/Stage_History append in `seq` order. Full resync reads one REPEATABLE READ snapshot and marks exactly the outbox rows visible in it as done. Runs every minute from the in-process scheduler; also `POST /api/jobs/sheets-sync`. Routes: `GET /api/sync/status`, `POST /api/sync/run`, `POST /api/sync/retry-failed`, `POST /api/sync/full-resync` (Super Admin). Notes get no tab (not in the brief); the lead row's "Last remark" is the last call remark.

**Milestone 5 (done):** `/dashboard` with URL filters, IST date maths in `lib/domain/date-range.ts` (Monday weeks, previous-period rules), SQL aggregations in `lib/db/queries/dashboard.ts`, view models + CSV tables in `lib/services/dashboard.ts`, `GET /api/dashboard/[widget]` CSV export (Admins). Admissions = entering Fee Paid or a won stage; conversion = admissions ÷ new leads in the period; funnel is a cohort. Lead list gained drill-down filters (`ev`, `evFrom`, `evTo`, `evBy`, `evStatus`, `evStage`, `campaign`, `minAge`) with a banner. No migration.

**Added after Milestone 3 (user request):** installable PWA, sessions that last until sign-out / disable (365-day idle limit, daily cookie refresh, admin "sign out of all devices"), web push (`push_subscriptions`, `notifications.push_status` outbox, minute scheduler + `/api/jobs/tick`) and the in-app bell — migration `003_push_notifications.sql`. This pulls the notifications part of Milestone 7 forward.

**Milestone 4 (done):** migration `004_lead_capture.sql` (intake outcomes `test`/`skipped` + retry time, per-form `value_mapping`/`last_test_at`/`lead_count`, import notifications, `reenquiry` stage-history reason). One intake pipeline for import / website / Meta / Google; Integrations settings page is Super Admin only; Google test leads and Meta testing-tool leads are recorded but never queued for calling.

## Confirmed decisions (2026-11-28)

1. "Counselling Done" status added; Demo Class Scheduled → Counselling Done stage.
2. **Not Reachable never closes a lead automatically.** After N failed attempts the log sheet only *shows a hint*; the lead closes only if the Caller explicitly picks **"Not Reachable – Closed"**.
3. Negative / invalid statuses → Lost. **Closed leads can be reopened:** a "Reopen lead" action (Admins, and Callers on their own leads) restores the last open stage before closing, keeps all history and logs a `reopened` event. **A junk lead (Fake, Duplicate, …) that re-enquires is reactivated automatically** with its past history; only Admitted leads are not reopened (they just get a re-enquiry event + notification).
4. **Several Facebook Pages** → `meta_pages` table, per-Page token encrypted with `APP_ENCRYPTION_KEY`; forms reference their Page.
5. **Hostinger Business web hosting, Node.js web app.** Deploy via GitHub/zip, `npm run build`, start `npm start`; cron via hPanel → Cron Jobs running `curl` against `/api/jobs/tick`. Password hashing uses `bcryptjs` (pure JS) so no native build step is needed on shared hosting.

Remaining questions 6–13 below: proceeding with the bold defaults.
The schema below is in `db/migrations/001_init.sql` (tables, indexes, triggers, timeline view) and `db/migrations/002_reference_data.sql` (seeded classes, programs, sources, stages, statuses, settings). Both apply cleanly on Postgres 17, and the delete-blocking triggers were tested.

Versions: Next.js **16.4** (App Router, Node runtime), `pg` 8.x, Node 24. In Next 16, `middleware.ts` is now called **`proxy.ts`**, so the role pre-check lives there.

---

## (a) Schema summary

| Area | Tables |
|---|---|
| Reference | `centres`, `classes`, `programs`, `lead_sources`, `pipeline_stages`, `call_statuses` (all soft-deactivated via `is_active`) |
| Users | `users`, `user_centres`, `sessions` |
| Leads | `leads`, `lead_intakes` (every inbound submission, used for idempotency and the raw log) |
| Activity | `calls`, `stage_history`, `notes`, `assignment_history`, `lead_events`, plus the **`lead_timeline` view** (UNION of all five, one shape: `activity_type, occurred_at, actor_id, data jsonb`) |
| Assignment | `assignment_rules`, `assignment_rule_members` |
| Ops | `notifications`, `audit_log`, `settings`, `sync_outbox`, `sheet_row_map`, `import_jobs`, `import_job_rows`, `rate_limits` |

Where I added to or deviated from the brief, and why:

1. **`lead_intakes` table.** If a Meta lead arrives with a phone we already have, no lead row is created, so `leads.external_lead_id` can't stop a webhook retry from logging the re-enquiry twice. Each submission is recorded here with `UNIQUE(channel, external_id)`. Backfill and retries then become no-ops. It also stores the raw payload for every enquiry, not just the first. `UNIQUE(source_id, external_lead_id)` on `leads` stays, as requested.
2. **`needs_attention_since` on leads.** This drives the "Unattended" queue. It is set on creation and on re-enquiry, and cleared when a call is logged. That makes the brief's "move it back into the unattended queue" a one-column update.
3. **`is_closed` on leads.** It mirrors "last status was terminal", so the queue queries use a partial index and need no join.
4. **Stable `code` columns** on stages, statuses and sources. Dashboard KPIs ("Counselling done", "Campus visits", "Applications") and system logic look rows up by code, so renaming a stage in the UI doesn't break reports.
5. **`pipeline_stages.kind`** (`open`/`won`/`lost`) replaces three booleans, so a stage can't be both won and lost.
6. **`call_statuses.counts_as_connected`** defines connect rate explicitly (see Q4). `calls.is_connected` snapshots it, so editing a status later doesn't rewrite history.
7. **`calls.client_call_id`** (unique) is an idempotency key, so a double-tap, a flaky mobile network or the future Android app can't create duplicate calls. **`calls.follow_up_due_at`** records which follow-up the call answered, which drives the "done on time" metric.
8. **`last_called_at` and `last_contacted_at`**: any attempt vs connected calls only.
9. **Round-robin cursor** lives in `user_centres.last_assigned_at` (and `assignment_rule_members.last_assigned_at`), not in a single settings pointer. The next caller is "active caller in this centre with the oldest `last_assigned_at`", picked with a row lock. This is concurrency-safe and stays fair when callers are added or deactivated.
10. **Delete blocking** covers `leads`, `calls`, `stage_history`, **and `audit_log`**, for both `DELETE` and `TRUNCATE`. Every FK is `ON DELETE NO ACTION`.
11. **Exactly one Super Admin** is enforced by a partial unique index.
12. **DB-backed rate limiting** (`rate_limits`), because Hostinger may run more than one Node process and there's no Redis.
13. **Import rows are staged in `import_job_rows`** and processed in chunks by repeated short requests. This avoids long-running requests that Hostinger may kill.

## Key behaviours

- **Saving a call** happens in one transaction: lock the lead row, insert the call, update counters, follow-up, `last_status_id`, `is_closed`, `needs_attention_since = NULL`, apply the stage rule, insert `stage_history` if the stage changed, insert `audit_log`, insert `sync_outbox` (lead upsert + call append + stage append).
- **Stage rule:** the status's `maps_to_stage_id` is applied **forward-only** (by sort order). Lost and Admitted always apply. The first connected call on a `New` lead moves it to `Contacted`. Admins can set any stage manually.
- **Escalation:** after `consecutive_not_connected >= 6` (setting), the log sheet suggests **"Not Reachable – Closed"** (terminal).
- **Re-enquiry:** look up the phone. If found: add a `lead_intakes` row, a `lead_events('reenquiry')` row, increment `enquiry_count`, set `needs_attention_since`, and reopen the lead if it was closed and its status isn't Fake or Admitted (stage goes back to `Contacted`). Then notify the owner.
- **Sheets outbox:** Leads-tab upserts are coalesced per lead, and the processor re-reads the current lead row, so stale payloads never overwrite newer data. Calls and Stage_History are appended in `seq` order.
- **Cron:** one endpoint `POST /api/jobs/tick` (header `x-cron-secret`) runs sheets sync, pending intake retries, follow-up reminders and cleanup. The individual job endpoints also exist.
- **CSRF:** every mutating `/api/*` request with a session cookie must send `x-csrf-token` matching the session's token. The `Origin` must also match `APP_URL`. Webhooks and cron use their own secrets instead.

## (b) Folder structure

```
.
├── app/
│   ├── layout.tsx, manifest.ts, globals.css
│   ├── (auth)/login/page.tsx
│   ├── (app)/                       # authenticated shell: header search, bell, work-queue side panel
│   │   ├── layout.tsx
│   │   ├── my-day/page.tsx
│   │   ├── leads/page.tsx, leads/new/page.tsx, leads/[id]/page.tsx
│   │   ├── dashboard/page.tsx
│   │   ├── imports/page.tsx, imports/[id]/page.tsx
│   │   ├── users/page.tsx
│   │   ├── sync/page.tsx
│   │   └── settings/{general,centres,classes,programs,sources,stages,statuses,assignment,integrations}/page.tsx
│   └── api/…                        # see (c)
├── components/
│   ├── ui/                          # shadcn
│   ├── layout/ (header, global-search, notification-bell, nav, queue-panel)
│   ├── leads/ (lead-form, lead-table, filters, bulk-actions)
│   ├── calls/ (call-button, log-call-sheet, status-picker, follow-up-picker, unlogged-banner)
│   ├── timeline/ (timeline, renderers keyed by activity_type)
│   └── dashboard/ (filter-bar, kpi-card, charts, tables)
├── lib/
│   ├── env.ts                       # zod-validated env, fail fast
│   ├── logger.ts, errors.ts, api.ts # route-handler wrapper: auth, zod, error → toast-safe JSON
│   ├── db/ pool.ts, tx.ts (withTransaction), queries/{users,leads,calls,dashboard,queue,settings,outbox,imports,intakes,notifications,search}.ts
│   ├── auth/ password.ts, session.ts, guards.ts (requireRole, scope), csrf.ts
│   ├── domain/ phone.ts, dates.ts (IST ranges/buckets), assignment.ts, stage-rules.ts, lead-intake.ts, call-log.ts
│   ├── integrations/ meta/, google-ads/, sheets/, whatsapp/ (placeholder)
│   ├── import/ parse-csv.ts, parse-xlsx.ts (exceljs), template.ts
│   └── validation/                  # zod schemas shared by client + server
├── db/migrations/001_init.sql, 002_reference_data.sql, …
├── scripts/ migrate.ts, seed.ts, create-super-admin.ts   # run via tsx
├── public/ sw.js, icons/
├── tests/ phone.test.ts, assignment.test.ts, dates.test.ts, outbox.test.ts   # vitest
├── proxy.ts                         # Next 16 "middleware": session cookie + role gate for pages
├── next.config.ts                   # output: 'standalone'
└── .env.example, README.md
```

## (c) API routes

Every route uses zod validation and a server-side role check. "Scope" means a Caller sees only their own leads and an Admin only their centres.

**Auth:** `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`

**Users:** `GET|POST /api/users` · `GET|PATCH /api/users/[id]` · `POST /api/users/[id]/deactivate` (body: `reassign: {mode: 'user'|'round_robin', userId?}`) · `POST /api/users/[id]/reactivate` · `POST /api/users/[id]/password`

**Settings:** `GET|POST /api/settings/[taxonomy]` and `PATCH /api/settings/[taxonomy]/[id]` · `POST /api/settings/[taxonomy]/reorder`. Here `taxonomy` is one of `centres|classes|programs|sources|stages|call-statuses`. Also `GET|PATCH /api/settings/app` and `GET|POST|PATCH /api/settings/assignment-rules[/id]`.

**Leads:** `GET|POST /api/leads` · `GET /api/leads/check-phone?phone=` · `GET|PATCH /api/leads/[id]` · `GET /api/leads/[id]/timeline` · `POST /api/leads/[id]/notes` · `POST /api/leads/[id]/stage` (admin) · `POST /api/leads/[id]/assign` · `POST /api/leads/bulk/assign` · `POST /api/leads/bulk/stage` · `GET /api/leads/export?format=csv|xlsx&…filters`. **No DELETE handlers anywhere.**

**Search / queue:** `GET /api/search?q=` · `GET /api/queue?callerId=&centreId=` · `GET /api/my-day`

**Calls:** `POST /api/calls` (contract documented for the future Android app: `client_call_id`, `called_at`, `duration_seconds`, `duration_is_approximate`, `source_of_log`) · `GET /api/calls` · `GET /api/calls/export`

**Imports:** `GET /api/imports/template?format=csv|xlsx` · `POST /api/imports` (upload) · `GET /api/imports/[id]` · `POST /api/imports/[id]/sheet` · `POST /api/imports/[id]/mapping` · `GET /api/imports/[id]/preview` · `POST /api/imports/[id]/run` (processes the next chunk) · `GET /api/imports/[id]/errors`

**Integrations:** `GET|POST /api/integrations/meta/webhook` · `POST /api/integrations/google-ads/webhook` · `POST /api/webhooks/leads` · `GET|POST /api/integrations/forms` · `PATCH /api/integrations/forms/[id]` · `POST /api/integrations/forms/[id]/detect-fields` · `POST /api/integrations/forms/[id]/backfill` · `GET /api/integrations/meta/forms` (lists the Page's forms through Graph) · `/api/integrations/whatsapp/*` reserved (returns 501)

**Dashboard:** pages are server components that read the URL filters and call `lib/db/queries/dashboard.ts` directly. `GET /api/dashboard/[widget]?…filters&format=csv` handles CSV export and client refresh.

**Notifications:** `GET /api/notifications` · `POST /api/notifications/read`

**Sync:** `GET /api/sync/status` · `POST /api/sync/run` · `POST /api/sync/retry-failed` · `POST /api/sync/full-resync`

**Jobs (cron, `x-cron-secret`):** `POST /api/jobs/tick` · `POST /api/jobs/sheets-sync` · `POST /api/jobs/intakes` · `POST /api/jobs/reminders` · `POST /api/jobs/cleanup`

**Health:** `GET /api/health` (DB ping)

## (d) Questions and assumptions

Defaults are in **bold**. Reply only where you disagree.

1. **Fifth status category `not_connected`.** The brief lists four categories but seeds a "Not connected" group. I added it as a real category, because the escalation and connect-rate logic need it.
2. **No seeded status maps to "Counselling Done".** I added a **"Counselling Done" status** and mapped **Demo Class Scheduled → Counselling Done**. Scholarship Test Registered changes no stage. OK?
3. **Escalation target.** "Not Reachable" is a follow-up status, so after 6 failed attempts I suggest a new terminal **"Not Reachable – Closed"** rather than making the original terminal.
4. **Connected-call definition.** Positive, neutral and negative statuses count as connected. Not-connected and invalid ones don't. Each status has an editable flag.
5. **Negative and invalid statuses move the stage to Lost.** Reports can still separate "lost" from "junk" by status category. Alternative: invalid statuses leave the stage alone.
6. **Who can create leads manually?** **Callers can, too.** The lead is assigned to the Caller who created it and limited to their centres.
7. **Can Callers change the stage manually?** **No.** Only through status mapping, per the brief.
8. **Admin with no centres linked means all centres.**
9. **Reassigned leads disappear for the previous Caller,** including their call history on that lead. Their calls still count in their performance stats.
10. **Meta:** ~~one Facebook Page~~ → superseded: **several Pages** (see confirmed decision 4 above).
11. **Hostinger plan:** Node.js web-app hosting (Business/Cloud) or a VPS? The design works on both. I just need to know whether `pm2` is available and how cron is configured, for the README.
12. **Google Sheets has a 10 million cell limit.** At about 40 columns, Leads and Calls together hold roughly 200k+ rows. That's fine for years at typical volumes. Later I can add yearly Calls tabs if needed.
13. **Fee Paid vs Admitted:** "Fee Paid / Admitted" goes straight to **Admitted**. The Fee Paid stage stays available for manual use, and the funnel counts Admitted leads as having passed Fee Paid.

## Milestone 1 scope (after approval)

Next.js 16 + TS strict + Tailwind + shadcn + ESLint/Prettier · `lib/env.ts` · `pg` Pool (Neon pooler, SSL, max 8, connect timeout + 1 retry) · `withTransaction` · `npm run migrate` · `npm run seed` + `npm run create-super-admin` · auth (bcrypt, sessions, cookie, CSRF, login rate-limit) · `proxy.ts` + `requireRole` guards · app shell (header with search placeholder, nav by role, queue-panel slot, PWA manifest).

To test it, I'll need a **Neon pooled connection string** in `.env.local`. Until then, I can run everything against the local Postgres.app.

---

## Milestone 8 (approved 2026-12-07): WhatsApp campaigns

**8a (done):** migration `007_whatsapp_setup.sql` (`wa_account`, `users.whatsapp_access / whatsapp_daily_limit`, `wa_segments`, `wa_segment_members`, `wa_optouts`, `wa_inbound`, `wa_webhook_events`). Session carries `waEnabled` / `waAccess`. Routes: `GET|PATCH /api/whatsapp/account` + `POST /api/whatsapp/account/test` (Super Admin), `GET /api/whatsapp/access` + `PATCH /api/whatsapp/access/[userId]`, `GET|POST /api/whatsapp/segments`, `POST /api/whatsapp/segments/upload` (preview / create), `GET|PATCH /api/whatsapp/segments/[id]`, `GET /api/whatsapp/segments/[id]/members`, `GET|POST /api/integrations/whatsapp/webhook`. Lead-filter segments are evaluated with the **owner's** scope. Delivery statuses and template events are stored pending in `wa_webhook_events` for 8b to apply.

**8b (done):** migration `008_whatsapp_campaigns.sql` (`wa_images` bytea, `wa_image_designs`, `wa_templates`, `wa_campaigns`, `wa_messages` — delete-blocked, unique per campaign + phone and per wamid). Personalised pictures render with **Skia (`@napi-rs/canvas`)** instead of Next's image renderer, which can't shape Bengali / Devanagari conjuncts; fonts from `@fontsource/noto-sans*`; JPEG output; served to Meta from a signed 7-day media URL. Templates: `lib/domain/wa-templates.ts` (Meta rules, components, send payload — URL suffix URL-encoded), submit with Resumable Upload sample (`META_APP_ID`), edit endpoint for rejected ones, sync, webhook approvals. Sender `lib/services/wa-sender.ts`: per-minute + kick on launch, SKIP LOCKED claims, per-owner daily allowance, account tier (unique numbers / 24 h), error classes in `lib/domain/wa-send.ts`, stale 'sending' → failed (never resent). Routes under `/api/whatsapp/{images,designs,templates,campaigns}` and `GET /api/integrations/whatsapp/media/[token]` (public, signed, rate-limited).

**8c (done):** migration `009_whatsapp_reports.sql` — `wa_inbound.message_id` (the campaign message a reply answers: quoted wamid, else latest message to that number within 7 days) and `opt_intent`; `lead_timeline` gains `whatsapp_out` (campaign messages with a lead) and `whatsapp_in` (the lead's messages). Queries `lib/db/queries/wa-reports.ts`, service `lib/services/wa-reports.ts`, filters/labels `lib/domain/wa-reports.ts`. Pages: campaign report (on `/whatsapp/campaigns/[id]`), `/whatsapp/replies`, `/whatsapp/opt-outs` (Admins). Routes: `GET /api/whatsapp/campaigns/[id]/export` (campaign visibility, rate-limited, audited), `POST /api/whatsapp/opt-outs` and `/opt-outs/remove` (Admins; removal needs a reason, audited), `POST /api/leads/[id]/whatsapp-opt-out` (anyone with the lead; one-way). The sender now also skips queued messages to numbers that opted out after launch.

Requested 2026-12-07. Decisions so far: **Meta WhatsApp Cloud API** (direct, official); **dynamic images are personalised by the CRM** (base design + text layers rendered per recipient); **segments from uploads and from CRM lead filters** (uploaded numbers are matched to leads, never turned into leads); access as below.

### Access

| | Super Admin | Admin (if granted) | Caller (if granted by an Admin) |
|---|---|---|---|
| Switch WhatsApp on/off for the account, connect the number | ✓ | | |
| Grant / remove WhatsApp access | Admins (and anyone) | Callers in their centres | |
| Segments (upload / lead filters) | all leads | their centres' leads | their own leads; uploads |
| Templates: create, design images, submit to Meta | ✓ | ✓ | use approved ones only *(default)* |
| Send campaigns | ✓ | ✓ | ✓ (up to a daily limit the Admin sets; default 500 messages) |
| Reports | all | all campaigns by users in their centres | their own campaigns |

Without the account switch on, nobody sees the WhatsApp section. Removing someone's access stops their scheduled campaigns.

### Setup (Settings → WhatsApp, Super Admin)
WABA ID, phone number ID and a permanent system-user token (stored encrypted with `APP_ENCRYPTION_KEY`, like the Meta Page tokens) → "Test connection" shows the number, display name, quality rating and messaging limit. Webhook: in the Meta app, WhatsApp → Configuration → callback `https://DOMAIN/api/integrations/whatsapp/webhook` (verify token = `META_VERIFY_TOKEN`, signature checked with `META_APP_SECRET`), fields `messages` and `message_template_status_update`. Default cost per message (₹, editable) for estimates.

### Data (migration 007)
`wa_account` (one row: ids, encrypted token, enabled, limits, cost rate) · `users.whatsapp_access`, `users.whatsapp_daily_limit` · `wa_segments` (`upload` | `lead_filter` with the saved filters) + `wa_segment_members` (E.164, name, extra columns jsonb, lead_id) · `wa_images` (base images and static headers, bytea ≤ 5 MB) · `wa_image_designs` (base image + text layers: field, position, font, size, colour, alignment, max width) · `wa_templates` (name, language, category, components, header type static/dynamic, Meta id, status, rejection reason) · `wa_campaigns` (owner, segment, template, variable mapping, status draft/scheduled/sending/paused/done/cancelled, scheduled_at, counts) · `wa_messages` (one per recipient: campaign, phone, lead_id, wamid UNIQUE, status queued/sent/delivered/read/failed, error code + text, timestamps, reply / button payload) · `wa_inbound` (replies) · `wa_optouts` (phone, reason, at). Messages and campaigns are never deleted.

### Flow
1. **Segment:** upload CSV/XLSX (phone + optional name / any columns), cleaned to E.164 (+91 default), duplicates / invalid listed; or save lead list filters (resolved at send time, so it's always current). Shows count, matched leads, opted-out numbers.
2. **Template builder:** header (none / text / image), body with `{{1}}…` variables, footer, buttons (URL, call, quick reply; a "Stop promotions" quick reply is offered by default), category (Marketing / Utility), language. Live WhatsApp-style preview. Static image → uploaded to Meta (resumable upload) for the approval sample. Dynamic image → pick a design; the sample is rendered with example values. Submit → status Pending; the webhook moves it to Approved / Rejected (with Meta's reason). "Sync from Meta" imports templates made in WhatsApp Manager.
3. **Image designer:** upload a base image, place text layers (name, centre, date, any segment column, fixed text), choose font (Noto Sans incl. Devanagari / Bengali), size, colour, alignment; preview with real segment rows. Rendered with Next's built-in image renderer (no new native dependency).
4. **Campaign:** segment + approved template + map each variable to a column / lead field / fixed text + image → preview 3 real recipients → cost estimate and daily-limit check → send now or schedule.
5. **Sending:** the in-process scheduler claims queued messages (SKIP LOCKED), sends at a safe rate within the number's 24-hour messaging tier and the sender's daily limit, retries rate-limit / temporary errors, never sends twice (one row per recipient, wamid stored). Personalised images are served to Meta from a signed, short-lived URL (`/api/integrations/whatsapp/media/<token>`), rendered on request — nothing stored per recipient. Opted-out numbers are skipped. Pause / resume / cancel.
6. **Reports:** per campaign — queued, sent, delivered, read, failed (grouped by Meta's reason, e.g. not on WhatsApp, marketing frequency limit, blocked), replies, button taps, opt-outs, estimated cost; per-recipient table with filters; CSV / Excel export. Each message (and reply) appears on the lead's timeline (`whatsapp_message` in `lead_timeline`). "STOP"-type replies and the stop button opt the number out automatically.

### Built in three stops
- **8a:** migration, Settings → WhatsApp (connect, test, enable), access grants and daily limits, webhook (signature, template status, delivery status, replies, opt-out), segments (upload + lead filters).
- **8b:** template builder with static images, image designer + dynamic rendering, submit / sync with Meta, campaign composer, preview, cost estimate, scheduling and the sending engine.
- **8c:** reports, exports, lead timeline, replies / opt-out list management, README (Meta setup steps).

Testing: a mock WhatsApp Graph API (like the Sheets mock) for automated tests; for real tests Meta's free test number (sends to up to 5 verified phones) before using the live number.

### You will need
A Meta Business portfolio (business verification recommended — it raises the limits), a WhatsApp Business Account with a phone number not on the WhatsApp app, a system user with `whatsapp_business_management` + `whatsapp_business_messaging`, and a payment method in WhatsApp Manager. Meta charges per delivered template message (Marketing in India ≈ ₹0.8–0.9; Utility less); new numbers start at 250 unique recipients a day and rise automatically with good quality. Recipients must have opted in to receive WhatsApp messages from the institute.

---

## Milestone 9 (chosen 2026-12-07): WhatsApp chat in the CRM

Two-way chat on the official business number (Cloud API), building on Milestone 8. Not WAHA / per-counsellor numbers (unofficial, ban risk).

- **Migration `010_whatsapp_chat.sql`:** `wa_inbound` gains `media_id / media_mime / media_name / read_receipt_at`; `wa_chat_messages` (staff messages: text or template, status + wamid, delete-blocked); `wa_chat_reads` (per-user read marker → unread counts); notification type `whatsapp_message`; `lead_timeline` gains `whatsapp_chat`.
- **Rules:** free text only within 24 h of the person's last message (`lib/domain/wa-chat.ts`); templates any time (not to opted-out numbers; count toward the sender's daily limit; header pictures served via a signed chat media token). Delivery statuses update chat messages through the same forward-only logic as campaign messages.
- **Visibility (`chatVisibleSql`):** Super Admin / all-centre Admins — all chats; others — numbers of leads in their scope, numbers their visible campaigns reached, chats they wrote in.
- **Code:** queries `lib/db/queries/wa-chat.ts`, service `lib/services/wa-chat.ts`, Graph `sendTextMessage / markMessageRead / downloadMedia` (token only sent to Meta hosts). Pages `/whatsapp/chats`, `/whatsapp/chats/[digits]`. Routes `POST /api/whatsapp/chats/[digits]/messages`, `GET /api/whatsapp/chats/media/[inboundId]` (safe types inline, others as download, nosniff). Webhook alerts the lead's owner (else campaign owner), deduped per 30 minutes.


---

## Milestone 10: Projects — many clients on one install (10a built 2026-12-07)

Decisions (user, 2026-12-07): **shared database** with a project column on every row · **one address**, pick the project after signing in · **only the platform Super Admin** sets up integrations.

### Model
- `projects` (name, slug, active). Existing data moves into a first project.
- Every client-data table gains `project_id` (~37 tables). Uniques become per project (e.g. lead phone, user email, settings key, Meta page per project; `wa_account` becomes one row per project).
- **Safety net: Postgres row-level security.** Each request runs with `app.project_id` set (transaction-local `set_config`, safe with Neon's pooler); policies on every table only show and accept that project's rows (`FORCE ROW LEVEL SECURITY`). `project_id` defaults to the current setting, so most of the 287 existing queries stay unchanged, and a forgotten filter returns nothing instead of another client's data.
- `lib/db/pool.ts` / `withTransaction` read the current project from AsyncLocalStorage (set from the session, the webhook, or the job loop). A query with no project set fails.

### People
- The platform owner is the **Super Admin of every project** (`platform_admins`, one login). Each client gets Admins and Callers as today. The client's top role is Admin.
- Accounts belong to one project. The same email may exist in two projects. At sign-in, if more than one account matches the email and password, the person picks the project. The Super Admin gets a project switcher in the header.

### Integrations per project (Super Admin only)
- **Shared on the server (one each):** Meta app (app ID/secret/verify token), Google service account, push (VAPID) keys.
- **Per project, in Settings:**
  - Website-form secret: each project gets its own, which also identifies the project.
  - Google Ads key.
  - Meta Pages: the webhook finds the project by page ID.
  - Google Sheet ID.
  - WhatsApp number: the webhook finds the project by phone-number ID.
- Background jobs (reminders, sheet sync, WhatsApp sender, outbox) loop over active projects.

### Platform pages (Super Admin)
`/platform/projects`:
- List projects with leads, users and last activity.
- Create a project: name, plus its first Admin.
- Rename or deactivate a project. Deactivating blocks sign-in and webhooks, and keeps the data.
- Enter a project.

### Built in two stops
- **10a:** migration 011 (projects, project_id, per-project uniques, RLS policies, existing data → first project), request context, sign-in with project choice, platform pages and switcher, per-project jobs, isolation tests (two projects, every list/detail/export/webhook).
- **10b:** integration settings move from the server file into each project's Settings (webhook secret, Google Ads key, sheet ID); Meta and WhatsApp webhooks route to the right project. Integration guide updated.

### 10a — built
- Migration 011 does the following:
  - Adds `project_id` and row-level security to 40 tables and makes uniqueness per project (lead phone, user email, settings key, template name…).
  - Adds `check_same_project` triggers on 32 tables, so links can't cross projects.
  - Adds `seed_project()` for a new client's default lists and the `crm_app` role.
- Changes in the app:
  - `lib/db/pool.ts`: project scope (`withProject` / `asPlatform` / `withoutProject`, resolved from the session). The scope is resolved before a connection is taken, so the pool can't deadlock.
  - Sign-in asks which project when needed. The Super Admin gets `/platform` and the open-project page `/platform/open/[id]`.
  - Jobs run per project (`lib/jobs/projects.ts`). Webhooks route by Page, key or WhatsApp account (`lib/services/project-routing.ts`). Signed media links carry the project.
- Tests: `tests/projects.test.ts`, plus API rules for platform routes and webhook routing. Checked end to end on a copy of the dev data:
  - Isolation, including another project's ids being refused.
  - Same email in two projects.
  - Deactivating a project.
  - Per-project jobs.
  - Production build.

### 10b — next
- Per-project website-webhook secret and Google Ads key, and a per-project Google Sheet ID in Settings. They replace the first-project defaults from the server file.
- Friendly messages when a Facebook Page or WhatsApp number is already connected in another project. Today these fail with a generic error.
- Update the integration guide (INTEGRATIONS-SETUP-GUIDE.txt) for projects.
