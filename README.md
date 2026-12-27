# Admissions CRM

Lead management and admissions tracking for a multi-centre coaching institute.
Next.js 16 (App Router) · TypeScript · Neon Postgres via `pg` (raw SQL, no ORM) · Tailwind + shadcn/ui.

See `PLAN.md` for the schema, API routes and confirmed decisions.

**Status:** Milestones 1–9 done (8: WhatsApp campaigns in 8a–8c; 9: WhatsApp chat in the CRM).
- M1: setup, schema, auth, role hierarchy, app shell.
- M2: settings lists, assignment rules, user management (with forced reassignment on deactivation), lead add/edit (no delete), lead list with filters / sorting / paging / bulk assign & stage, global search, live duplicate check, round-robin auto-assignment.
- M3: caller "My Day", live work queue (side panel / mobile sheet, admin caller & centre filters), call logging (tap-to-call → return detection → "Log this call" sheet, unlogged-call banner), auto stage rules, reopen lead, richer timeline.
- Added after M3: installable app, stay-signed-in sessions, push notifications + in-app bell (see below).
- M4: CSV/XLSX import wizard, website webhook, Meta Lead Ads and Google Ads lead forms (mapping UI, backfill, retries), re-enquiry handling for every channel (see "Lead capture").
- M5: overview dashboard — date presets / custom range, Day / Week / Month grouping, filters in the URL, KPI cards with % change, trend chart, cohort funnel, stage movement table, Caller performance, follow-up health, call outcomes (per Caller), source / campaign / program / class / centre performance. Every number opens the matching lead list; tables export to CSV (Admins). Definitions are under "About these numbers" on the page.
- M6: Google Sheets backup — transactional outbox drained every minute into Leads / Calls / Stage_History / Users tabs, Sheets sync status page with Sync now, Retry failed and Full resync (see "Google Sheets backup").
- M7: lead list and calls report exports (CSV / Excel), Calls report page, notification history page, security hardening (CSP, body-size limits, export rate limits + audit, route access tests), outbox-processor tests, and the DigitalOcean Droplet deployment kit (`deploy/`).

- M8a: WhatsApp — connect the WhatsApp Business number (Meta Cloud API), switch it on, give people access with daily limits, segments from uploaded number lists or lead filters, webhook for replies / opt-outs / delivery / quality (see "WhatsApp campaigns"). Templates, campaigns and reports follow in 8b / 8c.
- M8b: WhatsApp templates (builder, submit to Meta, approval by webhook, sync from WhatsApp Manager), pictures — the same for everyone or personalised per recipient (designer with Bengali / Hindi text) — and campaigns: variable mapping, live previews, cost estimate, send now or schedule, sending engine with daily limits, retries and automatic pausing.
- M8c: WhatsApp reports — per-recipient campaign report with filters and CSV / Excel export, why messages failed, button taps, replies inbox, campaign messages and replies on the lead's activity, opt-out list page, "Stop WhatsApp campaigns" on a lead.
- M9: WhatsApp chat in the CRM — conversations per number with unread counts, free replies inside the 24-hour window and templates outside it, received pictures / documents / voice notes, delivery and read ticks, alerts to the lead's owner, "Chat in CRM" on every lead, chat messages on the lead's activity.

**Hosting:** DigitalOcean Droplet (Ubuntu 24.04, Node 24, systemd, Caddy for HTTPS), database on Neon. See "Deploying to a DigitalOcean Droplet".

---

## Local development

Requirements: Node 22+ and a Postgres database (a Neon dev branch, or Postgres.app locally).

```bash
npm install
cp .env.example .env.local          # then fill it in (see below)
npm run migrate                     # applies db/migrations/*.sql
npm run seed                        # Super Admin + demo centres, users and 40 leads
npm run dev                         # http://localhost:3000
```

For a local Postgres, set `DATABASE_SSL=disable`. Generate secrets with `openssl rand -base64 32`.

Demo logins after `npm run seed` (password `Demo@12345`, Super Admin `ChangeMe@2026` unless set via env):

| Email | Role |
|---|---|
| owner@demo.local | Super Admin |
| admin@demo.local | Admin, all centres |
| admin.north@demo.local | Admin, North centre only |
| caller1@demo.local … caller4@demo.local | Callers (1–2 North, 3–4 South) |

### Scripts

| Script | What it does |
|---|---|
| `npm run migrate` | Applies pending migrations in order; records them in `schema_migrations` (with checksums). |
| `npm run db:check` | Read-only: confirms `DATABASE_URL` connects and lists applied migrations. |
| `npm run env:check` | Validates every server setting without starting the server. |
| `npm run seed` | Demo data. Refuses to run with `NODE_ENV=production` unless `--force`. **Demo leads can never be deleted** — use a Neon branch for demo data. |
| `npm run seed -- --admin-only` | Creates only the Super Admin from `SEED_SUPER_ADMIN_EMAIL` / `SEED_SUPER_ADMIN_PASSWORD`. |
| `npm run create-super-admin -- --email you@x.in --name "Your Name"` | Creates the one Super Admin (prompts for the password). |
| `npm run create-super-admin -- --reset` | New password for the Super Admin; signs out all their sessions. |
| `npm run build` / `npm start` | Production build (standalone) and server. |
| `ENV_FILE=/path/to/file npm run …` | Any CLI script reads that env file instead of `.env.local` / `.env` (used on the Droplet). |
| `npm test` · `npm run lint` · `npm run typecheck` · `npm run format` | Quality checks. |

### Rules baked into the database

- Leads, calls, stage history and the audit log **cannot be deleted** — `BEFORE DELETE` / `BEFORE TRUNCATE` triggers raise an error, even for the database owner.
- Only one Super Admin can exist (unique index).
- Users are deactivated, never deleted; deactivation ends their sessions immediately.

### Project layout

```
app/            pages ((auth), (app)) and API routes (app/api/**)
components/     ui/ (shadcn), layout/, auth/
lib/            env.ts, api.ts (route wrapper), auth/, db/ (pool, tx, queries/*)
db/migrations/  numbered SQL files
scripts/        migrate, seed, create-super-admin, env:check, postbuild, with-env
deploy/         Droplet kit: setup-droplet.sh, deploy.sh, upload.sh, lms.service, Caddyfile
tests/          vitest unit tests
proxy.ts        Next 16 "middleware": redirects signed-out visitors to /login
```

All SQL lives in `lib/db/queries/*` as typed, parameterised functions. Multi-statement writes use `withTransaction()`.

---

## Calls API (`POST /api/calls`)

Used by the "Log this call" sheet. It is a JSON contract, so a future Android companion app can use it too.

```json
{
  "leadId": "uuid",
  "clientCallId": "uuid generated on the device",
  "calledAt": "2026-11-29T05:30:00.000Z",
  "durationSeconds": 240,
  "durationIsApproximate": true,
  "sourceOfLog": "manual | device_calllog",
  "statusId": "uuid",
  "remarks": "at least 5 characters",
  "nextFollowUpAt": "ISO time; required unless the status is terminal",
  "stageId": "admins only: manual stage override",
  "priority": "hot | warm | cold",
  "details": { "centreId": "...", "classId": "...", "programId": "..." }
}
```

- **Idempotent:** sending the same `clientCallId` again returns the original call with `"duplicate": true`. Nothing is written twice, so retries after a bad network are safe.
- **Response:** `{ callId, duplicate, stageChanged, closed, consecutiveNotConnected }`.
- **Errors:** `{ error: { message, code, details?, requestId } }`. Codes: `bad_request` (400; `details` holds per-field messages), `unauthorized` (401), `forbidden` (403: lead outside your scope, or a missing CSRF token), `not_found` (404).
- **Stage rule:** an admin override wins. Otherwise a won or lost status always applies; the first connected call moves New → Contacted; a mapped status moves the stage forward only (setting `auto_stage_forward_only`); a non-terminal status on a closed lead reopens it.
- **Not reachable:** never closes a lead by itself. After N consecutive not-connected calls (setting `not_connected_escalation_attempts`, default 6) the sheet suggests "Not Reachable – Closed"; the caller decides.
- Every call writes the audit log and a Google Sheets outbox row in the same transaction.

## Installable app and push notifications

**Install:** the CRM is a Progressive Web App. Android/Chrome/Edge show an **Install** button on My Day ("Set up this phone") and in the account menu; on iPhone/iPad it's Safari → Share → **Add to Home Screen**. The installed app opens full-screen from its own icon.

**Staying signed in:** a sign-in lasts until the person signs out, an admin disables them, an admin uses **Users → ⋯ → Sign out of all devices** (lost phone), or their password is reset. Sessions also end after `SESSION_TTL_DAYS` (default 365) days of not opening the app at all. The login cookie is re-issued daily, so it never expires on its own.

**Push notifications** need the three `VAPID_*` variables (generate once with `npx web-push generate-vapid-keys`; changing them later makes every device turn notifications on again). Each person taps **Turn on notifications** once per device. What gets pushed:

| Alert | To | When |
| --- | --- | --- |
| New lead / leads assigned | the Caller | immediately (manual add, bulk assign, round-robin, deactivation hand-over; imports (one summary per Caller), website, Meta and Google leads) |
| Follow-up coming up | the Caller | `follow_up_reminder_minutes` before it's due (default 30) |
| Follow-up overdue | the Caller | 10 minutes after it was missed (looks back 6 hours) |
| New lead not called | the Caller, or the centre's Admins if unassigned | once `unattended_sla_minutes` passes (default 120) |
| Morning summary | each Caller with work | at `daily_digest_hour_ist` (default 9; −1 = off) |

- Each alert is sent once (dedupe keys). More than 3 alerts for one person at the same moment become one summary push.
- Every push is also stored in the in-app **bell**, so a missed push isn't lost.
- Pushes only go to devices whose sign-in is still valid. Signing out, being disabled, or "sign out of all devices" stops them at once.
- Lock-screen text shows lead names and course, never phone numbers.
- **iPhone/iPad:** iOS 16.4+ and only from the installed (home-screen) app. **Android:** Chrome, Edge, Samsung Internet.

**Scheduler:** the server checks for due reminders every minute (`INTERNAL_SCHEDULER=on`). The cron URL below does the same job and is a backup in case the host puts the app to sleep; running both is safe.

## Exports, Calls report and notifications

**Exports (Admins and the Super Admin, within their centres):**
- **Leads** → *Export* (top of the list): every lead matching the current filters, in the current sort. Select rows (or "Select all matching") and use *Export selected* for just those.
- **Calls** (sidebar) → *Export*: every call in the chosen IST date range and filters.
- Excel (.xlsx) or CSV (UTF-8, opens correctly in Excel). Columns are the same as the Google Sheets backup tabs, with IST times plus raw ISO columns.
- Up to 50,000 rows per file (narrow the filters to export more in parts); 20 exports per person per 10 minutes. Every export is written to the audit log (who, how many rows, which filters). Callers can't export.
- API: `GET /api/leads/export?format=csv|xlsx&<lead list filters>[&ids=a,b]`, `GET /api/calls/export?format=csv|xlsx&from=&to=&by=&centre=&status=&connected=yes|no`, `GET /api/calls?…` (JSON).

**Calls report** (`/calls`, Admins): every logged call, newest first, with date presets (today, yesterday, last 7 days, this / last month), Caller, centre, status and connected filters, and totals (calls, connected %, leads called, Callers).

**Notifications** (`/notifications`, everyone; "See all notifications" in the bell): your history, newest first, with an Unread filter and *Mark all as read*. Read notifications are removed after 90 days, unread ones after 180 (the lead timeline is the permanent record).

## Security

- Every API route goes through `route()` with an explicit access rule; `tests/api-security.test.ts` fails the build if a new route has none, if a public route lacks its secret / signature / rate limit, if a Caller can reach an admin area, or if any `DELETE` handler appears.
- Callers only ever see their own leads (enforced in SQL for lists, search, exports and single-lead routes — another Caller's lead answers 404). Admins with centres only see those centres.
- Cookie sessions (`HttpOnly`, `SameSite=Lax`, `__Host-` + `Secure` on https) plus a CSRF token and Origin check on every mutation.
- Rate limits (Postgres-backed): login, all webhooks, phone check, exports. Public endpoints refuse bodies over 1 MB; Caddy caps every request at 12 MB.
- Headers: Content-Security-Policy (same-origin only, no framing), HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, COOP.
- CSV exports neutralise spreadsheet formulas (`=`, `+`, `-`, `@`); Excel exports write text, never formulas.
- Errors reach the browser as a friendly message + request id; stack traces only go to the server log.
- Secrets: only in `/etc/lms/lms.env` on the server (root:lms, 640); never uploaded or committed (`.env*` is ignored, `deploy.sh` / `upload.sh` skip them). Caddy's access log redacts webhook / cron secrets.

## WhatsApp campaigns

Bulk WhatsApp template messages through Meta's **WhatsApp Cloud API**, from inside the CRM: connection and access, segments, templates with pictures, campaigns, reports, replies and the opt-out list.

**Who can do what**

| | Super Admin | Admin (when given access) | Caller (when given access by an Admin) |
|---|---|---|---|
| Switch WhatsApp on / off, connect the number | ✓ | | |
| Give / remove access, set daily limits | Admins and Callers | Callers in their centres | |
| Segments | sees all | own + their centres' users' | own |
| Lead-filter segments cover | all leads | their centres | their own leads |
| Templates and picture designs | make, submit | make, submit | use approved ones |
| Campaigns | sees all; sends | sees their centres' users'; sends | own; sends within the daily limit |
| Campaign reports and exports | all | own + their centres' users' | own |
| Replies inbox | all | replies to the campaigns they see + their centres' leads | replies to own campaigns + own leads |
| Opt-out list | add / allow again | add / allow again | — (can stop messages from a lead's page) |
| Chats | all | their centres' leads + people their centres' campaigns reached | own leads + people their campaigns reached |

Nobody but the Super Admin sees the WhatsApp section until it is switched on. Removing someone's access or switching WhatsApp off takes effect on their next click. Callers get a default limit of 500 messages a day (editable; blank = no limit).

**Meta setup, step by step (once, Super Admin)**

You need: a Meta Business portfolio (business verification recommended — it raises sending limits and lets the display name show), a phone number that is **not** registered on the WhatsApp or WhatsApp Business app (a new SIM or landline that can receive an OTP), and a payment method.

1. **Meta app** — developers.facebook.com → *My apps* → *Create app* → type **Business** → connect it to your business portfolio. (If Lead Ads already use an app, reuse it.) Add the **WhatsApp** product. Settings → Basic gives the **App ID** and **App secret** → server variables `META_APP_ID` and `META_APP_SECRET`; choose any long random `META_VERIFY_TOKEN`. Restart the service after changing `/etc/lms/lms.env` (`npm run env:check` validates it).
2. **WhatsApp Business Account and number** — app → WhatsApp → *API Setup*: Meta creates a test number you can use straight away (it can message up to 5 phones you verify there — good for a first trial). For the real number: *Add phone number* → display name (must match the institute's branding) → verify by SMS / call. In **WhatsApp Manager → Payment settings** add a payment method (needed for marketing messages).
3. **Permanent token** — business.facebook.com → *Settings* → *Users* → **System users** → *Add* (role Admin) → *Assign assets*: the app (full control) and the WhatsApp account (full control) → *Generate new token* for the app, expiry **Never**, permissions `whatsapp_business_management` and `whatsapp_business_messaging`. Copy it once. (The 24-hour token on the API Setup page expires — don't use it.)
4. **IDs** — app → WhatsApp → API Setup shows the **Phone number ID** and **WhatsApp Business Account ID**.
5. **In the CRM** — WhatsApp → Settings: paste the two IDs and the token → **Save and test**. The CRM checks them with Meta, shows the number, display name, quality rating and daily sending limit, and subscribes the app to the account's webhooks. The token is stored encrypted and never shown again.
6. **Webhook** — app → WhatsApp → *Configuration* → Edit: Callback URL `https://YOUR-DOMAIN/api/integrations/whatsapp/webhook`, Verify token = `META_VERIFY_TOKEN` → *Verify and save*. Under *Webhook fields* subscribe to `messages`, `message_template_status_update` and `phone_number_quality_update`. Every webhook is checked against `META_APP_SECRET`. Settings → WhatsApp shows when the last webhook arrived — send "hi" from your phone to the number to confirm it works.
7. **Go live** — the app must be in **Live** mode (app dashboard → *Publish*; needs a privacy-policy URL). Switch **WhatsApp campaigns** on and give people access under **WhatsApp → Access**.
8. **First campaign** — create a template (Templates → New), submit it, wait for *Approved*, upload a small segment with your own numbers, and send. Personalised pictures need the site on its public https address (Meta downloads each picture from it).

**Good to know:** new numbers can message 250 different people a day; Meta raises it (1K → 10K → 100K → unlimited) as long as quality stays good — few blocks / reports. Messages only to people who agreed to hear from the institute, a clear "Stop promotions" button, and not too many marketing messages per person keep quality high. Meta may hold back marketing messages to someone who got many recently (error 131049) — that isn't charged.

**Segments (WhatsApp → Segments)**
- **Upload numbers:** CSV or Excel, up to 20,000 rows. The mobile and name columns are detected (you can change them); numbers in any format are cleaned to +91…, repeats and invalid rows are skipped and listed. Every other column (centre, course, fee …) is kept for message variables and image text. Numbers that are already leads are linked to them; new numbers are **not** added as leads.
- **From lead filters:** filter the Leads list and choose **WhatsApp segment**. The filters are saved, not the leads: the list is worked out again at send time, always as its creator sees leads (a Caller's segment only ever covers their own leads).
- Segments are archived, never deleted.

**Opt-outs (WhatsApp → Opt-outs, Admins):** a reply of STOP / Unsubscribe / "Stop promotions" (the button), or बंद / বন্ধ, puts the number on the opt-out list; START puts it back. Opted-out numbers are never messaged — not even by a campaign that is already sending — and are shown in every segment. Admins can paste numbers to add (e.g. someone asked on a call) and **Allow again** with a reason (kept in the audit log); anyone who can open a lead can press **Stop WhatsApp campaigns** on it. Recipients must have agreed to receive WhatsApp messages from the institute.


**Templates (WhatsApp → Templates)** — every bulk message must use a template Meta has approved.
- Write the message with numbered variables `{{1}}`, `{{2}}` (filled per recipient at send time), an optional header (text, a picture the same for everyone, or a personalised picture), footer and buttons (quick reply, website — the link may end with a variable — or call). Marketing templates get a "Stop promotions" quick reply by default.
- The builder checks Meta's rules as you type (no variable at the very start / end, example values for every variable, lengths, button limits) and shows a phone preview. **Submit to Meta for approval** — usually minutes, sometimes up to a day; the status updates by itself (webhook). A rejected template shows Meta's reason and can be fixed and resubmitted under the same name.
- **Sync from Meta** pulls statuses and adds templates made directly in WhatsApp Manager (for those with a picture header, choose the picture on the template page — no new approval needed).
- Category: **Marketing** for offers, admissions, events; **Utility** for something the person already started (hall ticket, fee receipt, timing change). Meta re-checks it.

**Pictures**
- *Same for everyone:* upload a JPEG / PNG (≤ 5 MB) on the template.
- *Personalised (WhatsApp → Picture designs):* upload a base picture and place text boxes on it (drag, size, colour, bold, alignment, width). Text can use `{{name}}`, `{{first_name}}`, `{{centre}}`, `{{program}}` … or any uploaded column such as `{{Course}}`. Bengali and Hindi names render correctly (Noto fonts with proper conjuncts); long text wraps and shrinks to fit. **Exact preview** shows the server's real output. Meta approves the template with a sample rendered from the example values.
- Each recipient's picture is made when Meta fetches it from a signed, 7-day link (`/api/integrations/whatsapp/media/…`) — so the site must be reachable on its public https address. Nothing is stored per recipient.

**Campaigns (WhatsApp → Campaigns)**
1. Pick a segment and an approved template, and choose what fills each `{{n}}`: a recipient field (name, first name, any column / lead field) with an "if empty" value, or fixed text (which may itself contain `{{Course}}` etc.).
2. Check the three real previews (with their pictures), who is skipped (opted out), the cost estimate and how many days your limits need.
3. **Send now** or **Schedule** (IST, 5 minutes to 30 days ahead; the recipient list is worked out at that time).
4. The campaign page shows live progress: sent, delivered, read, failed, replied, opted out, skipped, waiting; pause, resume or cancel. Admins can pause / cancel campaigns of people in their centres.

**Reports**
- **Per campaign:** every recipient with their status and times (sent, delivered, read), why a message failed or was skipped, and their reply. Filter by Delivered / Read / Delivered-not-read / Failed / Replied / Opted out / Skipped …, search by number or name, and **Export** the filtered list to Excel or CSV (with the uploaded columns such as Course; every export is audited). Summary boxes show **button taps** (people per button) and **why messages failed** (grouped by Meta's reason).
- **Replies (WhatsApp → Replies):** everything people send to the number — replies, button taps, STOP / START — newest first, with the campaign it answers. A reply is tied to the message it quotes (button taps, swipe-replies), otherwise to the latest campaign message sent to that number in the previous 7 days. To answer, use WhatsApp on a phone; the CRM doesn't chat from the campaign number.
- **Lead activity:** campaign messages to a lead (with delivered / read / failed) and the lead's replies appear on the lead's timeline. Recipients are linked to leads by mobile number.

**Sending rules:** messages go out from the server every minute (and right after launch), within the sender's daily limit (Callers; resets at midnight IST) and the number's 24-hour messaging limit from Meta — the rest waits and continues automatically. A number never gets the same campaign twice; a message interrupted mid-send is marked failed rather than risked twice. Meta's answers decide what happens next: rate limits and outages are retried; "not on WhatsApp", marketing-frequency limits and similar fail only that recipient; a paused / mismatched template pauses the campaign; an invalid token, payment or account problem pauses all sending with a plain explanation (resume after fixing it).

**Chats (WhatsApp → Chats)** — two-way conversations on the same business number, from the CRM.
- One row per number, newest first, with unread counts (per person), a green dot while you can reply freely, and filters for Unread and Can-reply. The tab shows how many chats have unread messages.
- **The 24-hour rule (WhatsApp's, not ours):** for 24 hours after the person's last message you can write anything (free of charge). After that — or to start a conversation — only an approved template can be sent; its values can use `{{first_name}}`, `{{program}}`, `{{centre}}` …, with a live preview, and personalised pictures work as in campaigns. Templates from chats count toward the sender's daily limit, and are never sent to opted-out numbers (a free reply after they write is still allowed).
- Pictures, documents, voice notes and videos people send open inside the chat (fetched from Meta on demand — Meta keeps them about 30 days; nothing is stored in the CRM). Opening a chat sends WhatsApp's read receipt (blue ticks); your messages show sent / delivered / read ticks, and refusals show Meta's reason in plain words.
- When a message arrives, the lead's owner (else the campaign's owner) gets an in-app and push alert — at most one per chat every 30 minutes.
- Start a chat from any lead with **Chat in CRM**; a number that isn't a lead has **Add as lead** (name and number filled in). Chat messages appear on the lead's activity. The old per-message list is still under Chats → **Replies log**.

**Cost estimate rates** (₹ per delivered message, Marketing / Utility) are set on the Settings tab and shown before sending. Meta bills per delivered template message; new numbers start at 250 recipients a day and the limit rises automatically while quality stays good.

## Lead capture

Every way a lead comes in — import row, website webhook, Meta, Google — goes through one pipeline (`lib/services/intake.ts`):

- **New phone number** → new lead, stage *New*, owner by assignment rules → round-robin among the centre's Callers (or the form's default Caller), push to the owner. No centre → *Unassigned* queue for Admins.
- **Phone already a lead** → *re-enquiry* on the existing lead: enquiry count +1, back in the owner's *Unattended* queue, blank details filled in (nothing overwritten), timeline entry with the source/form, push to the owner. A **closed** lead (Lost, junk such as Fake/Duplicate…) is **reopened** to its last open stage; **Admitted** leads are not reopened. If the owner has been deactivated the lead is re-assigned.
- Every submission is stored in `lead_intakes` (raw payload, outcome, error). Platform ids (Meta `leadgen_id`, Google `lead_id`, website `external_id`) make retries and backfills safe: the same lead is never processed twice.
- Answers are matched to Settings loosely: "class_10", "10th", "Class X"-style text → *Class 10*; "north" → *Demo Centre — North*. Anything that can't be matched with certainty is **not guessed**: the lead keeps the form/import default and the original answer is saved as an extra field (`class (as entered)`), and you can add an answer-matching rule.
- Failures that may be temporary (Facebook down, token problem) are retried automatically with back-off (about 8 tries over a day) by the minute scheduler. *Settings → Integrations → Recent deliveries* shows every delivery with a **Retry** button.

### CSV / XLSX import (Import leads — Super Admin, Admins)

Upload (≤ 10 MB / 20,000 rows; pick the sheet if the workbook has several) → match columns (guessed from the headers and your last import) → defaults for blank cells (centre, source, program, class, owner: automatic / unassigned / one Caller; an "Assigned to" column with a Caller's email wins) → existing phones: **skip** or **update** → **check**: counts of new / existing / repeated-in-file / error rows, and every class/program/centre/source value that doesn't match Settings must be mapped (or "leave blank") before importing → import in chunks of 100 (pause/resume; closing the tab is safe, open the import again to continue) → summary + **download skipped & failed rows** as CSV (reason + original columns; fix and re-upload). Each Caller gets one notification ("12 new leads assigned to you"), not one per lead. Admins can only import into their own centres. A template (Excel, with a "Valid values" sheet, or CSV) is on the Import page.

### Website / landing pages — `POST /api/webhooks/leads`

Set `INBOUND_WEBHOOK_SECRET` (24+ random characters). Send it as `x-webhook-secret` (or `Authorization: Bearer …`, or `?secret=` for form builders that can't set headers). JSON, form-encoded or multipart; field names are matched loosely (`name`, `phone`/`mobile`, `email`, `class`, `program`/`course`, `centre`/`branch`, `city`, `utm_*`, `landing_page`, `form_name`, `external_id` …). Responses: **201** new lead, **200** re-enquiry or repeat of the same `external_id`, **422** `{error}` when the phone is missing/invalid, **202** stored and will be retried. CORS is open so a browser form can post directly, but prefer posting from your server so the secret isn't public. Example in *Settings → Integrations*.

### Meta Lead Ads (Facebook & Instagram) — several Pages supported

1. **Meta app:** [developers.facebook.com](https://developers.facebook.com/) → Create app → type **Business**, linked to your Business portfolio. Note the **App ID** and **App secret** (App settings → Basic).
2. **Server env:** `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN` (any random string, 16+ characters), optionally `META_GRAPH_VERSION` (default `v24.0`). Restart the app.
3. **Webhooks:** in the app, add the **Webhooks** product → object **Page** → Callback URL `https://YOUR-DOMAIN/api/integrations/meta/webhook`, Verify token = `META_VERIFY_TOKEN` → Verify and save → **Subscribe** to the `leadgen` field. (The URL must be public https; Meta verifies it immediately.)
4. **Permissions:** `leads_retrieval`, `pages_manage_metadata`, `pages_manage_ads` (needed to list the Page's lead forms), `pages_show_list`, `pages_read_engagement` (plus `ads_read` if you want ad / ad set / campaign **names**; without it only their ids are stored). While the app is in Development mode these work for app admins/testers; for production switch the app to **Live** (Meta requires Business verification and may ask for App Review / Advanced access for `leads_retrieval`).
5. **Page access token** (per Page): Graph API Explorer → your app → *Get User Access Token* with the permissions above → *Get Page Access Token* is short-lived, so exchange the **user** token for a long-lived one:
   `GET https://graph.facebook.com/v24.0/oauth/access_token?grant_type=fb_exchange_token&client_id=APP_ID&client_secret=APP_SECRET&fb_exchange_token=SHORT_USER_TOKEN`,
   then `GET https://graph.facebook.com/v24.0/me/accounts?access_token=LONG_USER_TOKEN` — the `access_token` listed for each Page does not expire. (A System User token from Business settings also works and doesn't depend on a person's account.)
6. **Leads access:** Facebook Page → Settings → *Leads access* (Leads Access Manager): make sure your app (CRM) is allowed. If this list is restricted and the app isn't on it, Facebook sends the webhook but refuses to return the lead.
7. **Connect in the CRM** (Super Admin): *Settings → Integrations → Connect a Page* with the Page ID and the token. The app checks the token, stores it **encrypted** (AES-256-GCM with `APP_ENCRYPTION_KEY`), subscribes the Page to `leadgen` and pulls its lead forms. Then for each form: **Mapping & defaults** (fields are pre-matched; set a default centre / program / Caller if the form doesn't ask), and **Backfill** (up to 90 days) to pull leads you already had in Meta.
8. **Test:** [Lead Ads Testing Tool](https://developers.facebook.com/tools/lead-ads-testing) → pick the Page and form → *Create lead*. It appears under *Recent deliveries* as **Test lead** (test leads are recorded, never put in a calling queue). Forms you hadn't synced are created automatically when their first lead arrives.

Re-connecting a Page with a new token is the fix for "token expired / permission removed" errors; then press **Retry** on the failed deliveries.

### Google Ads lead forms

1. *Settings → Integrations → Add Google form* (a name for you). The CRM generates a **key**.
2. Google Ads → the campaign's **lead form asset** → *Lead delivery* → *Webhook integration*: Webhook URL `https://YOUR-DOMAIN/api/integrations/google-ads/webhook`, Key = the key from step 1 → **Send test data**. The test shows up as **Test lead** and teaches the CRM the form's columns (Full name, Phone, custom questions…); check **Mapping & defaults**.
3. Real leads arrive within seconds; Google's own retries are de-duplicated by `lead_id`. The same key can be used on several Google forms (each gets its own row, copying the first form's settings). **New key** invalidates the old one — update Google Ads right after.

---

## Google Sheets backup

Neon is the master copy. Every change to a lead, call, stage or user writes a `sync_outbox` row in the same transaction; the server drains the outbox into one Google Sheet every minute (in-process scheduler, plus `POST /api/jobs/sheets-sync` / `POST /api/jobs/tick` with the `x-cron-secret` header). If Google is down or the sheet isn't shared, the app keeps working and only the outbox grows.

**Set up (once):**
1. Google Cloud Console → create/pick a project → enable the **Google Sheets API**.
2. IAM & Admin → Service accounts → create one → Keys → Add key → JSON.
3. `base64 -w0 key.json` (Mac: `base64 -i key.json`) → `GOOGLE_SERVICE_ACCOUNT_JSON_BASE64`. Then delete the downloaded file.
4. Create an empty Google Sheet, **Share** it with the service account's `client_email` as **Editor**, and put the ID from its URL in `GOOGLE_SHEETS_SPREADSHEET_ID`.
5. `npm run migrate` (adds `sync_state`) and restart. On the first run the app creates the tabs and fills them from the database (automatic full resync). Changing the spreadsheet ID later does the same for the new sheet.

**Tabs:** `Leads` (one row per lead, updated in place — the `sheet_row_map` table remembers each lead's row), `Calls` and `Stage_History` (append-only), `Users`. Values are written RAW (phone numbers stay text, nothing is treated as a formula). Times are IST `YYYY-MM-DD HH:mm`; `(ISO)` columns hold UTC. The tabs carry a "warning only" protection. If someone sorts or deletes rows anyway, the sync notices (it reads back the Lead ID cells before each write) and re-maps rows from the sheet; if a whole tab is deleted, it rebuilds the spreadsheet.

**Retries:** a batch Google rejects is retried after 1, 2, 4 … minutes and marked **failed** after 8 tries. Spreadsheet-wide problems (bad key, not shared, wrong ID, quota, outage) instead pause the whole sync (1 → 30 minutes) without using up any tries; the status page says what is wrong.

**Sheets sync page** (`/sync`, Admins): health, last successful sync, waiting / failed counts, the last error, failed rows (linked to the lead), **Sync now**, **Retry failed**, and **Full resync** (Super Admin; clears and rewrites the four tabs from one consistent database snapshot — changes made meanwhile are synced right after, so nothing is lost or doubled). Synced outbox rows are purged after 30 days.

**Volume:** ~4 Google requests per 200 changes; a full resync writes 2,000–5,000 rows per request at under 60 requests a minute. A Google Sheet holds 10 million cells. A lead with ~3 calls and ~2 stage changes uses about 125 cells across the tabs, so one spreadsheet lasts to roughly 80,000 leads; after that, point `GOOGLE_SHEETS_SPREADSHEET_ID` at a new sheet (it is rebuilt automatically).

## Projects (many clients on one install)

One install serves several clients. Each client is a **project** with its own users, centres, leads, settings, WhatsApp number and integrations. Everything lives in one database.

- **Separation is enforced by the database.** Every client table has `project_id` with row-level security (migration `011_projects.sql`). The app runs every statement as role `crm_app` with the project set for that transaction (`lib/db/pool.ts`). So a query only ever sees its own project's rows; with no project set, it sees nothing. Links between tables are also checked: a lead can't point to another project's centre or caller.
- **The Super Admin is the platform owner.** That account has no project (`users.project_id IS NULL`) and can open any project from **All projects** (`/platform`): create a client project together with its first Admin, rename it, deactivate it (its people are signed out and its webhooks stop; nothing is deleted) or reactivate it. The Super Admin's push notifications switch to the right project when tapped.
- **Everyone signs in at the same address.** If the same email and password exist in several projects, the person picks one after signing in.
- **Background jobs run once per project:** reminders, WhatsApp sending and the Sheets backup.
- **Each webhook finds its project:**

  | Webhook | How the project is found |
  |---|---|
  | Meta | By Facebook Page ID |
  | Google Ads | By the form key |
  | WhatsApp | By WhatsApp Business Account and number |
  | Website form | Until Milestone 10b, the secret in the server file belongs to the first project ("Main") |

- **Google Sheets:** until Milestone 10b, the sheet in the server file is the first project's backup.
- **Code rules for new work:**
  - Code in Route Handlers and pages runs in the session's project automatically.
  - Webhooks and jobs use `withProject(id, fn)`.
  - Cross-project lookups use `asPlatform(fn)`. Use it only for sign-in, the project list and routing.
  - Never connect with `getPool()` directly from app code.
  - New tables holding client data need `project_id`, the `project_rows` policy and `FORCE ROW LEVEL SECURITY` (copy the pattern in migration 011).

## Deploying to a DigitalOcean Droplet

One always-on Node process behind Caddy (automatic HTTPS). Reminders, push and the Sheets sync run inside it every minute, so **no cron job is needed**. The database stays on Neon. Everything is in `deploy/`:

| File | What it does |
|---|---|
| `setup-droplet.sh` | One-time server setup (run as root). Safe to re-run. |
| `deploy.sh` | Builds and rolls out a release (run as `lms`). Also `--rollback`. |
| `upload.sh` | Deploy from your Mac without GitHub. |
| `lms.service` | systemd unit (sandboxed, listens on 127.0.0.1:3000 only). |
| `Caddyfile` | HTTPS reverse proxy, 12 MB request cap, access log without secrets. |

### 1. Before you start

- **Droplet:** Ubuntu 24.04, **2 GB RAM** recommended (the build needs ~1.5 GB; the script adds 2 GB swap, so 1 GB works but builds slowly). Region: Bangalore (BLR1) — Neon's `ap-southeast-1` is close. Add your SSH key when creating it.
- **DNS:** an `A` record for your domain (e.g. `crm.yourinstitute.in`) → the Droplet's IP. Wait until `ping crm.yourinstitute.in` shows that IP — Caddy needs it to get the certificate.
- **Neon:** the **pooled** connection string (host contains `-pooler`, ends with `?sslmode=require`).
- **Code:** either a private GitHub repo (recommended: `git init`, commit, push) or nothing extra — `upload.sh` copies the folder from your Mac. On the Mac, keep the project folder on **"Always Keep on This Device"** in OneDrive, or the upload can stall on cloud-only files.

### 2. Set up the server (once)

```bash
# on your Mac, in the project folder
scp -r deploy root@DROPLET_IP:/root/lms-deploy
ssh root@DROPLET_IP
# on the Droplet (leave out REPO_URL if you will use upload.sh)
DOMAIN=crm.yourinstitute.in ACME_EMAIL=it@yourinstitute.in \
REPO_URL=git@github.com:you/admissions-crm.git \
bash /root/lms-deploy/setup-droplet.sh
```

It installs Node 24, Caddy, a firewall (only SSH / HTTP / HTTPS), swap and automatic security updates; creates the `lms` user and `/srv/lms`; installs the service and Caddy site; and writes `/etc/lms/lms.env` with fresh `CRON_SECRET`, `APP_ENCRYPTION_KEY` and `INBOUND_WEBHOOK_SECRET`. With `REPO_URL` it creates a deploy key and prints it if GitHub refuses — add it under the repo's *Settings → Deploy keys* (read-only) and run the script again.

### 3. Fill in the settings

```bash
nano /etc/lms/lms.env
```

At minimum `DATABASE_URL`. For push: run `npx web-push generate-vapid-keys` on your Mac and fill in `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT=mailto:you@…` (all three or none). Optional groups (Meta, Google Sheets) are also all-or-none — see `.env.example`. Format: `KEY=value`; **wrap a value in double quotes if it contains `#`** (otherwise the rest is read as a comment). Never change `APP_ENCRYPTION_KEY` once Meta Pages are connected (their tokens are encrypted with it).

### 4. First deploy

```bash
sudo -iu lms ./deploy.sh main        # from GitHub
# or, from your Mac:  deploy/upload.sh lms@crm.yourinstitute.in
```

`deploy.sh` builds into a new folder `~/releases/<time>-<commit>` while the old release keeps serving: `npm ci` → `npm run env:check` (stops on a bad setting) → `next build` → `npm run migrate` → switch the `~/current` link → restart → wait for `/api/health`. If the new release isn't healthy within a minute it switches back automatically. The last 3 releases are kept.

Then create the Super Admin and open the site:

```bash
sudo -iu lms sh -c 'cd current && ENV_FILE=/etc/lms/lms.env npm run create-super-admin -- --email you@institute.in --name "Your Name"'
```

`https://crm.yourinstitute.in/api/health` → `{"ok":true,"db":"up"}`.

### Updating, rolling back, logs

```bash
sudo -iu lms ./deploy.sh main            # deploy the latest commit (or deploy/upload.sh from the Mac)
sudo -iu lms ./deploy.sh --rollback      # back to the previous release (migrations are not undone)
journalctl -u lms -f                     # app log (JSON lines)
sudo systemctl restart lms               # restart after editing /etc/lms/lms.env
tail -f /var/log/caddy/lms-access.log    # requests
```

Migrations only ever add (new tables / columns / indexes), so the previous release keeps working after a migration and a rollback is safe.

### Integrations after go-live

- **Meta Lead Ads:** webhook URL `https://YOUR-DOMAIN/api/integrations/meta/webhook`, verify token = `META_VERIFY_TOKEN` (see *Lead capture*).
- **Google Ads lead forms:** `https://YOUR-DOMAIN/api/integrations/google-ads/webhook` + the form's key from Settings → Integrations.
- **Website forms:** `https://YOUR-DOMAIN/api/webhooks/leads` with header `x-webhook-secret: <INBOUND_WEBHOOK_SECRET>`.
- **WhatsApp:** callback `https://YOUR-DOMAIN/api/integrations/whatsapp/webhook`, verify token = `META_VERIFY_TOKEN` (see *WhatsApp campaigns*).
- **Google Sheets backup:** share the sheet with the service account email (Editor) — see *Google Sheets backup*.

### Backups and monitoring

- **Database:** Neon keeps point-in-time history (length depends on your Neon plan — check it covers at least 7 days). The Google Sheets backup is a second, readable copy.
- **Uptime:** point a free monitor (UptimeRobot, Better Stack …) at `/api/health`; it answers 503 if the database is unreachable.
- **Droplet:** enable DigitalOcean's weekly backups (+20 %) if you want the server itself snapshotted; it holds no data other than `/etc/lms/lms.env` — keep a copy of that file somewhere safe.
- **Optional extra trigger:** the scheduler runs inside the app; a cron job is only a belt-and-braces backup: `curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://YOUR-DOMAIN/api/jobs/tick`.
- If you ever put Cloudflare in front, add its IP ranges as `trusted_proxies` in the Caddyfile so rate limits see real client addresses.

---

## Phase 2 design notes (not built)

**WhatsApp via WAHA** (self-hosted, one linked number per counsellor). The Cloud API webhook now lives at `/api/integrations/whatsapp/webhook` (Milestone 8); other paths under `/api/integrations/whatsapp/*` still return 501.

- `whatsapp_sessions` — `id, user_id, waha_session_name, phone_e164, status (qr_pending|connected|disconnected), last_seen_at`.
- `whatsapp_messages` — `id, session_id, lead_id (nullable), direction (in|out), wa_message_id UNIQUE, from_e164, to_e164, body, media jsonb, sent_at, status`.
- Flow: WAHA webhook → `POST /api/integrations/whatsapp/webhook` (secret header) → upsert message idempotently on `wa_message_id` → match `leads.phone` by E.164 → add a `whatsapp_message` branch to the `lead_timeline` view (the timeline UI is already keyed by `activity_type`).
- Sending: lead page → `POST /api/integrations/whatsapp/send` → WAHA `sendText` for the counsellor's own session.
- Later: Meta WhatsApp Cloud API for template reminders; native Android companion app posting to `POST /api/calls` with `source_of_log = 'device_calllog'`.

## Copy of the database on the Droplet (every 5 minutes)

Neon is the primary database. This app's every-minute scheduler keeps it awake around the clock,
which is more than the free plan's compute allowance, so the project needs a paid Neon plan.
`deploy/db/` keeps a copy in Postgres on the Droplet.

```bash
scp -r deploy/db root@DROPLET_IP:/root/lms-db
ssh root@DROPLET_IP 'bash /root/lms-db/setup-local-db.sh'       # PG_MAJOR must be >= Neon's version
ssh root@DROPLET_IP 'systemctl start lms-db-backup'             # run once now
```

- Runs every 5 minutes. Rebuilds the local `lms` database from a fresh dump of Neon; keeps every
  dump from the last 24 hours and one per day for 14 days in `/srv/lms/backups`. Neon is only
  read; a failed run keeps the previous copy.
- It is not a live replica: it can be up to 5 minutes behind. Each run pulls the whole database
  from Neon, so data transfer grows with the data. Check: `journalctl -u lms-db-backup`.
- Failover: in `/etc/lms/lms.env` set `DATABASE_URL` to `LOCAL_DATABASE_URL` from
  `/etc/lms/backup.env` and `DATABASE_SSL=disable`, then `systemctl restart lms`. The backup job
  refuses to run while the CRM is not on Neon. Keep a copy of `lms.env` off the Droplet.
