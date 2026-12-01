# PLAN.md — Basil & Brass Headcount (M0)

## 1. How it fits together (one paragraph)

The host uploads an Excel file. The **validator** checks it and either rejects it
(listing every problem) or creates a **run**. Invites go out at once. From then on,
a **tick** runs every minute (cron-job.org, plus the open dashboard). Each tick
does the same thing for every open run: read new emails from Gmail → match each to
a guest → clean it → parse it (Gemini, or the keyword parser as backup) → check
the evidence → update the guest → ask the **scheduler** what to send now → send it
safely. When the window closes, the **allocator** hands out seats, and the
**report formatter** writes the final report. Every step writes a ledger row.

```
 Excel ─► validator ─► run + guests ─► invites
                                         │
 cron / dashboard ─► tick ─┬─ IMAP poll ─► match ─► clean ─► parse ─► evidence check ─► guest state
                           ├─ scheduler.nextActions(run, guests, now) ─► outbound (insert → send → mark)
                           └─ at close: allocator ─► escalations ─► waitlist ─► final report
                                         everything ─► ledger
```

Only the box "parse" uses AI. Everything else is plain code in `/lib/core`.

## 2. Folder structure

```
basil-brass-headcount/
├─ app/
│  ├─ page.tsx                      Home: upload, template link, error list, sandbox toggle
│  ├─ runs/[runId]/page.tsx         Run dashboard (timeline, seat meter, guests, ledger, report)
│  ├─ runs/[runId]/audit/page.tsx   Audit page (linked from the report)
│  ├─ evals/page.tsx                Eval accuracy table
│  └─ api/
│     ├─ events/route.ts                    POST upload
│     ├─ events/[runId]/route.ts            GET status JSON
│     ├─ events/[runId]/report/route.ts     GET report text (409 until closed)
│     ├─ events/[runId]/refresh/route.ts    POST dashboard-triggered tick (throttled)
│     ├─ tick/route.ts                      GET ?key=CRON_SECRET
│     ├─ health/route.ts                    GET DB/SMTP/IMAP/Gemini-key check
│     └─ template/route.ts                  GET blank template.xlsx
├─ lib/
│  ├─ core/            PURE — no I/O, no clock, no AI. 100% unit-tested.
│  │  ├─ types.ts
│  │  ├─ validator.ts         workbook rows → {errors, warnings, event, guests}
│  │  ├─ scheduler.ts         nextActions(run, guests, now) → list of sends
│  │  ├─ guestState.ts        applyParsedReply(guest, parse, at, closeAt) → new state
│  │  ├─ allocator.ts         allocate(guests, capacity) → seated / waitlisted
│  │  ├─ finalStatus.ts       final status per guest
│  │  ├─ report.ts            formatReport(...) → exact text
│  │  ├─ replyCleaner.ts      strip quotes/signatures
│  │  ├─ autoReply.ts         isAutoReply / isBounce from headers+text
│  │  ├─ evidence.ts          quote check + post-validation of AI output
│  │  ├─ dietary.ts           vocabulary + synonym mapping
│  │  ├─ ruleParser.ts        keyword fallback parser
│  │  └─ templates.ts         email subjects and bodies
│  ├─ excel/readWorkbook.ts   exceljs → plain rows (handles hyperlinks, rich text, formulas)
│  ├─ db/  pool.ts, schema.sql, migrate.ts, repo.ts
│  ├─ email/ sender.ts (interface), gmail.ts, resend.ts, outbox.ts (sandbox), imap.ts
│  ├─ ai/  gemini.ts, prompt.ts, parseReply.ts (gemini → retry → rules, with cache)
│  ├─ engine/ tick.ts, closeRun.ts, sendQueue.ts, ingest.ts, matcher.ts
│  └─ sandbox/ personas.ts, clock.ts
├─ evals/  replies.json (40+ labelled), run-evals.ts
├─ fixtures/  make-fixtures.ts, valid.xlsx, err-*.xlsx (one per error code)
├─ tests/  *.test.ts (vitest)
├─ DECISIONS.md   README.md   .env.example   .gitignore
```

## 3. Database schema (Neon Postgres, all times `timestamptz` in UTC)

```sql
runs (
  id uuid PK, event_id text, event_name text, venue_capacity int,
  host_email text, reminder_gap_min numeric, rsvp_window_min numeric,
  mode text CHECK (mode IN ('real','sandbox')),
  state text CHECK (state IN ('sending_invites','open','closing','closed')),
  close_step text,              -- where the close state machine is (D-81)
  t0 timestamptz, close_at timestamptz, closed_at timestamptz,
  warnings jsonb, source_filename text,
  sandbox_speed numeric, sandbox_origin_real timestamptz, sandbox_origin_virtual timestamptz,
  report_text text, created_at timestamptz DEFAULT now()
)

guests (
  run_id uuid FK, guest_id text, PRIMARY KEY (run_id, guest_id),
  roster_order int, excel_row int, name text, email text, vip boolean,
  intent text,               -- none | attending | declined | unclear
  plus_ones int, party_size int,
  attending_since timestamptz,   -- queue position (D-39)
  first_human_reply_at timestamptz,
  clarification_sent boolean, clarification_answered boolean,
  opted_out boolean,
  dietary jsonb,             -- [{person, label, raw, evidence}]
  final_status text, final_count int,
  why text                   -- the one-line receipt shown on the dashboard
)
-- unique (run_id, lower(email))

outbound (
  id bigserial PK, run_id uuid FK, target text,   -- guest_id or 'HOST'
  kind text,  -- invite|reminder|clarify|waitlist|escalation|report
  seq int, UNIQUE (run_id, target, kind, seq),     -- D-95: sends cannot double
  to_email text, subject text, body text,
  message_id text UNIQUE,                          -- D-97
  status text CHECK (status IN ('queued','sending','sent','failed','unknown','suppressed')),
  attempts int, last_error text, created_at, sent_at,
  virtual_at timestamptz                           -- sandbox clock time
)

rejections (                 -- rejected uploads (no run created)
  id bigserial PK, event_id text, host_email text, filename text,
  errors jsonb, warnings jsonb, email_status text, created_at
)

inbound (
  id bigserial PK, source text,          -- 'imap' | 'sandbox'
  mailbox text, uidvalidity bigint, uid bigint, UNIQUE (mailbox, uidvalidity, uid),
  message_id text, in_reply_to text, references_ids text[],
  from_email text, subject text, received_at timestamptz,
  headers jsonb, raw_text text, clean_text text,
  run_id uuid NULL, guest_id text NULL, match_method text,
  disposition text,  -- matched | auto_reply | bounce | own_message | unknown_sender
                     -- | after_close | sender_mismatch | unmatched
  parse_status text, -- pending | done | not_needed
  parse_attempts int, next_parse_at timestamptz
)

parses (
  id bigserial PK, inbound_id bigint FK, parser text,   -- gemini | rules | cache
  model text, raw_output jsonb, validated jsonb,
  dropped jsonb,     -- facts thrown away because evidence failed (receipts!)
  created_at
)

ledger (                     -- append-only; trigger rejects UPDATE/DELETE (D-04)
  id bigserial PK, run_id uuid NULL, guest_id text NULL,
  at timestamptz DEFAULT now(), virtual_at timestamptz NULL,
  kind text, reason text, data jsonb
)

imap_state  (mailbox text PK, uidvalidity bigint, last_uid bigint)
parse_cache (key text PK, output jsonb, created_at)          -- D-77
throttle    (name text PK, last_at timestamptz)              -- D-106
sim_replies (run_id, guest_id, persona, due_virtual_at, text, delivered boolean)
eval_runs   (id bigserial PK, ran_at, parser, model, summary jsonb, rows jsonb)
```

## 4. Environment variables (`.env.example`, real values only in `.env.local`)

```
DATABASE_URL=            # Neon pooled connection string
APP_BASE_URL=            # e.g. https://basil-brass.vercel.app (used in report link)
CRON_SECRET=             # long random string
EMAIL_PROVIDER=gmail     # gmail | resend
GMAIL_USER=
GMAIL_APP_PASSWORD=
RESEND_API_KEY=          # optional
RESEND_FROM=             # optional
GEMINI_API_KEY=
GEMINI_MODEL=            # confirmed at M4
```

## 5. Risks I see (and what I'll do)

| # | Risk | Mitigation |
|---|------|------------|
| 1 | **Gemini free-tier daily cap.** Recent reports put free Flash at ~20 requests/day; one 120-guest event or one eval run blows through that. | Default to Flash-Lite (D-78), parse cache (D-77), small batches, keyword fallback so the app still works. Confirm real limits in AI Studio at M4. |
| 2 | **Gmail sending limits** (~500/day for a personal account). A grader uploading many files could hit it, and Gmail may lock the account. | 500-guest cap per file; failed sends retried then marked failed, never crash. Resend adapter as plan B. |
| 3 | **App passwords blocked** on school/Workspace accounts. | Use a personal Gmail with 2-Step Verification. |
| 4 | **Public app, no login** = anyone can make it email anyone (spam risk to your Gmail). | Brief requires no login. I'll add a light upload rate limit (e.g. 30 uploads/hour) — tell me if that could clash with the grader. |
| 5 | **Vercel function time limit.** IMAP + Gemini + SMTP in one minute-tick can be slow. | Time budget per tick (~45 s), batch sizes, resumable close (D-81). |
| 6 | **Replies landing in Spam** aren't seen by IMAP INBOX polling. | Health page warns; README tells you to mark the first one "Not spam". Possibly also poll the Spam folder — **will decide in M3**. |
| 7 | **cron-job.org misses a minute** or Vercel cold-starts → close up to ~1–2 min late. | Close uses Gmail's received time (D-40), so lateness never changes who is in; the dashboard also ticks. |
| 8 | **Excel quirks** (hyperlinked emails, `60.0`, merged/blank rows, renamed sheets). | D-14/15/16 + a fixture per quirk. |
| 9 | **Deployment Protection** on Vercel would make the grader see a login page. | M7 checklist: turn it off for Production. |
| 10 | **Gmail threading** groups all "[EV-01] Final headcount" mails from repeated uploads into one thread; the grader may read the wrong one. | Each report has its run's audit link; can't fully control the grader's reader. |
| 11 | **Grader's exact expectations** for edge cases (D-38, D-47, D-49) aren't in the brief. | Written down here so you can defend them; easy to flip because they're one function each. |

## 6. Milestones (stop after each)

M0 this document · M1 pure core + tests + fixtures · M2 DB + upload API + UI ·
M3 Gmail in/out + tick + live 3-guest test · M4 Gemini + evals ·
M5 close logic + live waitlist/escalation test · M6 sandbox + polish ·
M7 GitHub + Vercel + cron + README + demo script.

### What you can set up while you review (no code needed)
1. **Neon**: sign up at neon.tech → New project (region: Singapore, closest to Pune) → copy the *pooled* connection string. Don't paste it in chat; you'll put it in `.env.local` in M2.
2. **Gmail**: on a personal Gmail, turn on 2-Step Verification → search "App passwords" in your Google Account → create one called "Basil Brass". Also: Gmail Settings → *Forwarding and POP/IMAP* → Enable IMAP.
3. **Gemini**: aistudio.google.com → Get API key. Note which Flash / Flash-Lite models it lists and their limits.
4. Accounts on **GitHub**, **Vercel** (sign in with GitHub), **cron-job.org**.
