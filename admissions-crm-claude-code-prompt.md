# Build Prompt: Admissions Lead Management System (Phase 1)

You are building a lead management and admissions-tracking system for a multi-centre coaching institute (JEE, NEET, NTSE, Foundation, etc.). **Callers** (also called counsellors in this brief) call leads from their own mobile phones and log every call with a predefined status, remarks and a next follow-up. Admins and the Super Admin watch progress on a dashboard. Read this whole brief, then **give me an implementation plan and the database schema for approval before writing application code**. After that, build milestone by milestone and stop at the end of each milestone so I can test.

---

## 1. Tech stack (fixed — do not substitute)

- **Next.js (latest stable, App Router) + React + TypeScript**
- **Neon Postgres** as the only database
- **No ORM.** No Drizzle, no Prisma. Use `pg` (node-postgres) with a single shared `Pool` and **raw, parameterized SQL** only (never string-concatenate user input into SQL).
  - Put all queries in a `lib/db/queries/*` layer with typed functions (e.g. `getLeadById(id): Promise<Lead>`), so pages and route handlers never write SQL inline.
  - Use a small `withTransaction(fn)` helper for multi-statement writes.
- **Migrations:** plain numbered SQL files in `/db/migrations` (`001_init.sql`, `002_...sql`), plus a small Node script (`npm run migrate`) that applies pending files in order and records them in a `schema_migrations` table. Also add `npm run seed` that creates one admin user and some demo data.
- **UI:** Tailwind CSS + shadcn/ui. **Charts:** Recharts. **Validation:** zod on every API input. **Dates:** date-fns + date-fns-tz.
- **Google Sheets backup:** the official `googleapis` package with a Google service account.
- **CSV import:** papaparse.
- **Auth:** build it in-house and keep it simple. Use email + password with bcrypt hashes, a `sessions` table, and an httpOnly, secure, sameSite cookie. Role checks go in middleware and in every route handler.

**Timezone:** all business logic and reporting runs in **Asia/Kolkata**. Store every timestamp as `timestamptz` in UTC and convert for display and date filters. Weeks start on **Monday**.

**Phone numbers:** normalize to E.164 (default country +91) before storing. Use the normalized number to detect duplicates.

---

## 2. Hosting target: Hostinger

The app will be deployed on Hostinger (Node.js web app hosting, or a VPS if needed). Design for that:

- Set `output: 'standalone'` in next.config and run it with `next start` / `node server.js`. Do not depend on any Vercel-only features (no Vercel Cron, no Edge-only APIs, no Vercel KV/Blob).
- Assume there may be **no reliable always-on background worker**. Any background job must be triggered by an **HTTP endpoint protected by a secret header** that Hostinger's cron (or any external cron) can call every 1–5 minutes.
- Connect to Neon with the **pooled connection string** (`-pooler` host) and `sslmode=require`. Keep the Pool size modest (about 5–10). Neon may cold-start after idle time, so add a short connect timeout with a single retry.
- All configuration goes through environment variables. Provide a `.env.example`. Validate env vars at startup with zod and fail fast if any are missing.
- Write a **README section "Deploying to Hostinger"** with build commands, env vars, how to run migrations, how to set up the cron job, and how to share the Google Sheet with the service account.

---

## 3. Users and roles

Three roles, in this hierarchy:

- **Super Admin** (the owner; exactly one, created by the seed script / a CLI command, never from the UI):
  - Creates and deletes **Admins**. Can optionally limit an Admin to one or more centres.
  - Has every Admin power across all centres.
  - Manages global settings: centres, classes, programs, call statuses, lead sources, pipeline stages, and the Meta / Google Ads integrations.
- **Admin:**
  - Creates and deletes **Callers**, and assigns or reassigns leads to Callers. All of this applies only within the Admin's centres, if the Admin is centre-scoped.
  - Sees all leads in scope, the dashboard and every Caller's activity.
  - Can import leads and add new call statuses, sources and programs (if the Super Admin allows it via a setting).
  - Cannot create or delete Admins.
- **Caller:** sees only leads assigned to them. Can log calls (status + remarks + next follow-up), update lead details and add notes.

**User "delete" is a soft deactivation.** The user can no longer log in, but their call history stays intact. When a Caller is deactivated, the UI must force reassignment of their open leads, either to a chosen Caller or by round-robin.

**Nobody can delete leads, not even the Super Admin.**
- There is no delete button and no delete API.
- Add a Postgres trigger that raises an error on `DELETE` from `leads`, `calls` and `stage_history`.
- Junk leads are handled by marking them with a status such as *Fake* or *Duplicate*. They then drop out of the working queues but stay in the database and in reports.

---

## 4. Core data model (propose the final schema for approval)

Minimum tables (use `uuid` primary keys, plus `created_at` and `updated_at` on every table):

- `users`: name, email, phone, password_hash, role (`super_admin` / `admin` / `caller`), is_active, created_by
- `user_centres`: links Admins and Callers to centres.
- `sessions`
- `centres`: name, city, address, is_active. Super Admin-managed.
- `classes`: seed with Class 6, 7, 8, 9, 10, 11, 12, 12th Pass / Dropper. Ordered and editable.
- `programs`: seed with JEE (Main + Advanced), JEE Main, NEET, NTSE, Foundation (6–10), Olympiads, KVPY / IAT, CUET, Boards (CBSE / State), MHT-CET, WBJEE, Scholarship Test. Editable, with an `add new` option.
- `lead_sources`: e.g. Website, Meta Lead Form, Google Ads Lead Form, Walk-in, Referral, Education Fair / Seminar, School Activity, CSV/XLSX Import, Scholarship Test. Editable.
- `call_statuses`: the **predefined status list every call must use**. Editable from the UI ("Add new status"), but statuses are only deactivated, never deleted. Each status has:
  - name and colour
  - category: `positive` / `neutral` / `negative` / `invalid`
  - `requires_follow_up` (boolean)
  - `is_terminal` (true means the lead leaves the active calling queue)
  - optional `maps_to_stage_id`, which auto-moves the lead's pipeline stage
  - sort order

  Seed with the statuses below (*FU* = follow-up required, *T* = terminal):

  - **Positive:**
    - Interested (FU)
    - Very Interested / Hot (FU)
    - Demo Class Scheduled (FU)
    - Campus / Centre Visit Scheduled (FU)
    - Visited Centre (FU)
    - Scholarship Test Registered (FU)
    - Application Form Filled (FU)
    - Fee Paid / Admitted (T, maps to Admitted)
  - **Neutral:**
    - Call Back Later (FU)
    - Parent to Decide (FU)
    - Will Visit Later (FU)
    - Exam Next Year / Next Batch (FU)
    - Thinking / Comparing Institutes (FU)
    - Wants Online Only (FU)
    - Wants Offline Only (FU)
    - Asked for Details on WhatsApp (FU)
  - **Not connected:**
    - Not Reachable (FU)
    - Not Answered / Ringing (FU)
    - Switched Off (FU)
    - Busy (FU)
  - **Negative:**
    - Not Interested (T)
    - Can't Afford / Fee Issue (T)
    - Hindi Medium (T)
    - Distance / Location Issue (T)
    - Already Joined Elsewhere (T)
    - Program Not Offered (T)
    - Language Barrier (T)
  - **Invalid:**
    - Fake Lead (T)
    - Wrong Number (T)
    - Duplicate (T)
    - Invalid Number (T)

  Repeated "not connected" statuses should auto-escalate: after N attempts (setting, default 6), suggest marking the lead Not Reachable as terminal.
- `pipeline_stages`: admin-managed, ordered, each with a flag `is_won` / `is_lost` / `is_open`. Seed with:
  New → Contacted → Interested → Counselling Done → Campus Visit Scheduled → Campus Visit Done → Application Submitted → Fee Paid → **Admitted** (won) / **Lost** (lost)
- `leads`:
  - Basic details: full_name, phone (normalized, unique among non-deleted leads), alt_phone, email, city, state
  - Academic details: centre_id, class_id, program_id, school_name, board, medium
  - Source: source_id, campaign / ad set / ad / form name, utm fields, external_lead_id (Meta leadgen_id / Google lead_id, unique per source to prevent double-imports)
  - Parent details: parent_name, parent_phone, marks / percentage (optional)
  - Ownership, stage and status: assigned_to, current_stage_id, **last_status_id**, last_remarks, priority (hot / warm / cold)
  - Follow-up: next_follow_up_at
  - Call counters: first_called_at, last_contacted_at, total_calls, connected_calls
  - Admission: admission_date, fee_amount (optional)
  - Extras: custom_fields `jsonb` for extra fields, raw_payload `jsonb` (the original integration payload)
  - **No delete column.** Leads are never deleted.
- `calls`: one row per call attempt.
  - lead_id, counsellor_id, called_at
  - **status_id** (required, from `call_statuses`)
  - duration_seconds (nullable; see Section 6), remarks (required text)
  - stage_before, stage_after
  - next_follow_up_at
  - source_of_log (`manual` | `device_calllog`, kept for later)
- `stage_history`: every stage change, with who changed it, when, and from which stage to which.
- `notes`: free-form remarks not tied to a call.
- `assignment_history`
- `audit_log`: who changed what (entity, entity_id, action, diff jsonb).
- `sync_outbox`: for Google Sheets sync (see Section 8).
- `settings`: key/value jsonb, e.g. the round-robin pointer and sheet IDs.

- `integration_forms`: one row per Meta or Google Ads form. Holds the platform, form id, form name, default centre / program / source, a field-mapping jsonb, and is_active.
- `import_jobs`: CSV/XLSX import runs with their summary and error rows.

Add indexes for:
- leads: assigned_to + next_follow_up_at, current_stage_id, last_status_id, centre_id, class_id, program_id, created_at, phone, and (source_id, external_lead_id) unique
- calls: (called_at, counsellor_id)
- search: enable the `pg_trgm` extension and add trigram GIN indexes on name, email and phone

Also add the `BEFORE DELETE` triggers that block deletes (Section 3).

**Put dashboard aggregations in SQL** (`date_trunc` with `AT TIME ZONE 'Asia/Kolkata'`), not in JavaScript loops.

---

## 5. Lead capture

1. **Manual add form**, mobile friendly, with centre, class and program dropdowns. Check for a duplicate phone number in real time and, if found, show the existing lead with a link to it.
2. **CSV and XLSX upload** (Super Admin / Admin). Parse XLSX with `exceljs` (not the outdated `xlsx` npm package).
   - Provide a downloadable template file.
   - Steps:
     1. Upload the file and pick a sheet if it's an XLSX with several.
     2. Map columns to fields. Remember the last mapping.
     3. Set default centre, program, source and assignee for rows that leave them blank.
     4. Preview rows, highlighting duplicates and invalid phone numbers.
     5. Choose to skip or update duplicates.
     6. Run the import in chunks.
   - Finish with a summary report of inserted, updated, skipped and failed rows, with a downloadable error file.
   - Unknown class or program values are flagged for mapping, not silently dropped.
3. **Direct Meta Lead Ads integration** (no Zapier):
   - Webhook endpoint `GET/POST /api/integrations/meta/webhook`:
     - Handle the hub.challenge verification with a verify token from env.
     - Verify `X-Hub-Signature-256` with the app secret.
     - Subscribe to the Page `leadgen` field.
   - On each event, fetch the full lead from the Graph API using `leadgen_id` and a long-lived Page access token from env/settings.
   - Map the form's field names to lead fields via `integration_forms` (a mapping UI in settings, auto-detected from a sample lead). Store the raw payload and campaign / ad / form names.
   - Make it idempotent on leadgen_id.
   - A "Backfill" button pulls the leads of the last N days for a form from the Graph API. This catches leads missed during downtime.
   - The README must document the Meta app setup steps: app, permissions (`leads_retrieval`, `pages_manage_metadata`, `pages_show_list`, `pages_read_engagement`), subscribing the Page and getting the token.
4. **Direct Google Ads Lead Form integration:**
   - Webhook endpoint `POST /api/integrations/google-ads/webhook` that accepts Google's lead form webhook JSON.
   - Validate the `google_key` against the key configured per form.
   - Map `user_column_data` (column_id / string_value) to lead fields via `integration_forms`.
   - Store campaign / ad group / form ids, and make it idempotent on `lead_id`.
   - Respond 200 quickly. Accept Google's test leads but flag them as test.
5. **Generic inbound webhook** `POST /api/webhooks/leads` (secret token) for the website and landing pages.
6. **Auto-assignment** when a new lead arrives:
   - Round-robin among active Callers **of the lead's centre**, with optional rules by program or source.
   - If the centre has no Callers, put the lead in an "Unassigned" queue visible to Admins.
   - Admins can bulk-assign and bulk-reassign.
7. **Duplicate handling:** if a lead with the same phone already exists, do not create a new one. Log a "re-enquiry" activity on the existing lead (with the new source / form) and move it back into the Caller's unattended queue. If it had a terminal status other than Fake or Admitted, reopen it. Notify the owner in the app.

---

## 6. Calling workflow (the most important screen)

Counsellors use their own phones. The counsellor UI must be **mobile-first** and must also work as an installable **PWA** (manifest + basic service worker for the app shell).

- **"My Day" home screen for counsellors**, in this order:
  1. Overdue follow-ups (red)
  2. Today's follow-ups
  3. New uncalled leads
  4. Everything else

  Show counts at the top.
- **Lead card / detail page.** Shows:
  - Name, course, source, stage badge and priority
  - A big **Call** button (`tel:` link), plus a **WhatsApp** button (`https://wa.me/<number>` link, which just opens WhatsApp; no automation in Phase 1)
  - The full timeline of calls, stage changes, notes and assignments
- **Post-call logging.** When the counsellor taps Call, record the tap timestamp. When they come back to the app (`visibilitychange` / focus), **automatically open the "Log this call" sheet**. The sheet has:
  - **Status** (required): chosen from the predefined `call_statuses` list, grouped by category, with big colour-coded tap targets and search. Admins see an "+ Add new status" option inline; Callers don't.
  - **Remarks** (required, minimum about 5 characters)
  - **Next follow-up date and time** (required when the status has `requires_follow_up`, hidden for terminal statuses). Quick chips: +2h, This evening 6pm, Tomorrow 11am, +3 days, +1 week, plus a calendar and time picker.
  - The pipeline stage updates automatically from the status's `maps_to_stage_id`. Admins can also change the stage manually.
  - Optional fields: priority, plus inline editing of centre, class, program and other lead details.

  Store `duration_seconds` as the approximate time between the tap and the return, and flag it as approximate. If the counsellor dismisses the sheet without logging, show a persistent banner: "You have 1 unlogged call".
- **Saving a call log** happens in one transaction:
  1. Insert the call row.
  2. Update the lead's counters, stage, next_follow_up_at and last_contacted_at.
  3. Insert a stage_history row if the stage changed.
  4. Insert the audit_log row.
  5. Insert the sync_outbox row(s).
- **Persistent side panel (the work queue).** Always visible on desktop; on mobile, a drawer opened from a badge button. It refreshes every 60 seconds, and each item opens the lead with one tap. For Callers it shows their own leads; Admins can filter it by Caller or centre. Sections, each with a count badge:
  1. **Unattended:** leads never called, or with no status logged yet. Sorted oldest first, showing lead age ("3h ago", "2d ago"); red when older than the SLA setting (default 2 hours).
  2. **Overdue follow-ups:** past follow-up date and time, most overdue first.
  3. **Today's follow-ups:** grouped by time slot, each showing the exact follow-up time, last status and last remark.
  4. **Upcoming follow-ups:** the next 7 days, grouped by date, each with the exact date and time.
- **Future-proofing (do not build now):** design the calls API (`POST /api/calls`) so that a future native Android companion app (Capacitor wrapper that reads the device call log) can post verified call duration and status with `source_of_log = 'device_calllog'`. Document the API contract in the README.

---

## 7. Overview dashboard (admin / manager; counsellors see a version showing only their own data)

**Global filter bar**, applied to every widget on the dashboard:
- **Calendar date-range picker** with presets:
  - Today, Yesterday
  - This Week, Last Week
  - This Month, Last Month
  - Last 30 days, Last 90 days
  - Custom range
- **Group by:** Day / **Week** / **Month** toggle, which controls the trend charts.
- Filters for centre, class, program, Caller, source, status and stage. Centre-scoped Admins see only their centres.
- Keep the filter state in the URL query string, so a view can be bookmarked and shared.

**Widgets:**
1. **KPI cards**, each with a % change vs the previous equivalent period:
   - New leads
   - Calls made, and connected calls with connect rate %
   - Leads contacted (unique)
   - Counselling done
   - Campus visits
   - Applications
   - Fees paid / Admissions
   - Lead → admission conversion %
   - Average time to first call (from lead created to first call)
2. **Weekly / monthly trend chart:** new leads, calls and admissions over time, grouped per the toggle.
3. **Pipeline funnel:** counts at each stage and stage-to-stage conversion %.
4. **Status breakdown table** for the period. Rows are weeks or months, columns are stages, and each cell is the number of leads that entered that stage in that period. Exportable to CSV.
5. **Counsellor performance table**, sortable. Columns:
   - Leads assigned
   - Calls, connected calls and connect rate
   - Average calls per lead
   - Follow-ups due vs done on time, and overdue count
   - Admissions and conversion %
6. **Source and course performance:** leads, admissions and conversion % per source and per course.
7. **Follow-up health:** overdue follow-ups by counsellor, and leads never called (older than 24 hours).
8. **Call status breakdown:** count and % of each status in the period, stacked by category. Show it per Caller too, to spot a Caller marking too many leads Fake or Not Reachable.
9. **Centre and program comparison:** leads, calls, admissions and conversion % per centre and per program.
10. **Source / campaign performance:** including Meta and Google Ads form and campaign names.

All numbers must be clickable, opening a pre-filtered lead list. Everything must work on mobile, with the charts stacking.

---

## 8. Google Sheets backup (every record stored in Neon AND mirrored to Google Sheets)

Neon is the source of truth; Google Sheets is a live backup that non-technical staff can read. Use the **transactional outbox pattern** so the database is never blocked by, or out of sync with, Sheets:

- Every write that changes a lead, call, stage, note or assignment inserts a row into `sync_outbox` **in the same transaction**. The row holds: entity type, entity id, operation, payload jsonb, status (`pending` / `done` / `failed`), attempts, last_error and next_attempt_at.
- `POST /api/jobs/sheets-sync`, protected by a `CRON_SECRET` header and called by Hostinger cron every 1–2 minutes:
  - Pick pending rows with `SELECT ... FOR UPDATE SKIP LOCKED` in batches of about 100.
  - Write them to Google Sheets using **batched** API calls (respect Sheets API quotas).
  - Mark the rows done, or retry with exponential backoff. After 8 attempts, mark the row failed.
- One spreadsheet (ID from env), with these tabs:
  - **Leads:** one row per lead, **upserted** by lead_id, with all current fields, including centre, class, program, source / form, current stage, owner, last status, last remark and next follow-up. Keep a `lead_id → sheet row number` mapping table in Neon so updates hit the correct row.
  - **Calls:** append-only, one row per call, with lead name, phone, counsellor, outcome, remarks, stage before and after, and next follow-up.
  - **Stage_History:** append-only.
  - **Users:** a reference tab.
- Format human-readable timestamps in IST in the sheet. Keep the raw ISO timestamp in a separate column.
- An admin **"Sync status" page** showing pending/failed counts and the last successful sync time, with "Retry failed" and "Full resync" buttons. Full resync rebuilds every tab from Neon.
- Auth: a Google service account JSON key from env (base64-encoded). The sheet is shared with the service account email.
- If Sheets is down, the app keeps working normally; only the outbox grows.

---

## 9. Other requirements

- **Lead list and global search:**
  - **A search bar in the top header, available on every page**, that searches by **name, mobile number or email**.
    - Phone search must match any format the user types (with or without +91, spaces, dashes or a leading 0) and partial digits (e.g. the last 4–5 digits).
    - Name and email search use partial / fuzzy matching (pg_trgm).
    - Results appear as you type (debounced), and all results respect role scope.
  - Filters: **centre, class, program (JEE, NEET, NTSE …)**, last status, stage, Caller, source / form, priority, date created, follow-up due, never called / no status.
  - Server-side pagination and sortable columns.
  - Bulk actions: assign / reassign, change stage, export CSV / XLSX. There is no bulk delete.
- **In-app notifications** (bell icon) for: a new lead assigned to you, a re-enquiry on your lead, and follow-ups due within the next 30 minutes (polling is fine).
- **Exports:** CSV export of any filtered lead list or calls report (admin/manager only).
- **Security:**
  - Rate-limit login and webhook endpoints.
  - Enforce role checks server-side on every route.
  - Counsellors must never be able to fetch another counsellor's leads through the API.
  - Add CSRF protection for cookie-authenticated mutations.
- **Error handling:** friendly toasts in the UI, structured server logs, no stack traces sent to the client.
- **Code quality:** strict TypeScript, ESLint and Prettier, clear folder structure. Write unit tests for phone normalization, round-robin assignment, dashboard date-range and grouping maths (IST week boundaries), and the outbox processor.

---

## 10. Phase 2 (DO NOT BUILD NOW — only leave clean extension points)

**WhatsApp via WAHA** (self-hosted WhatsApp HTTP API, linked-device method), one WhatsApp number per counsellor:
- Inbound and outbound message sync into the lead timeline.
- Automatic matching of chats to leads by phone number.
- Sending from inside the lead page.
- Session/QR management per counsellor in admin.

Later still: the official Meta WhatsApp Cloud API for bulk template messages (reminders), and the native Android call-log companion app.

For now, only:
- Keep the lead timeline component generic (activity types), so `whatsapp_message` can be added later.
- Reserve the route namespace `/api/integrations/whatsapp/*`.
- Add a short "Phase 2 design notes" section to the README describing the planned tables (`whatsapp_sessions`, `whatsapp_messages`) and the webhook flow.

---

## 11. Milestones (stop after each for my review)

1. Project setup, env validation, DB pool, migration runner, schema + seed (including the Super Admin CLI and the delete-blocking triggers), auth, and the Super Admin / Admin / Caller hierarchy, plus the app layout.
2. Settings (centres, classes, programs, call statuses, sources, stages); user management (Super Admin manages Admins, Admins manage Callers); lead create / edit (no delete), lead list, global search and filters, duplicate detection and assignment.
3. Caller mobile "My Day", the side-panel work queue, the lead detail timeline, and the call logging flow with status + remarks + follow-up (Section 6).
4. CSV / XLSX import, the generic webhook, and the direct Meta Lead Ads and Google Ads Lead Form integrations, with a form-mapping UI and backfill.
5. Overview dashboard with the calendar filter and weekly/monthly grouping (Section 7).
6. Google Sheets outbox sync and the sync status page (Section 8).
7. Notifications, exports, security hardening, tests, README and Hostinger deployment guide.

Before Milestone 1, reply with:
- (a) the final SQL schema
- (b) the folder structure
- (c) the list of API routes
- (d) any questions or assumptions

Wait for my go-ahead before writing application code.
