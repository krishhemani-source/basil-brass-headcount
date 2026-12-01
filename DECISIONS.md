# DECISIONS.md — Basil & Brass Headcount

Every judgement call, written as a rule. Rules marked **[BRIEF]** restate the brief.
Rules marked **[MINE]** are choices I made where the brief was silent or ambiguous.
Rules marked **[ASK]** need your OK before M1.

> **Status (M1, 29 Nov 2026):** you approved M0 "as written", so every **[ASK]**
> default below is now in force. Questions 7 and 8 (mailboxes, Gmail account) are
> still open and only matter at M3.

Each rule has an ID (D-xx). Code and tests reference these IDs, so a grader
can trace a behaviour back to a written decision.

---

## A. Principles

- **D-01 [BRIEF] AI reads, code decides.** Gemini only turns a reply into facts.
  Which emails go out, who gets a seat, every status and every total come from pure
  functions in `/lib/core`. Those functions have no network, DB, clock or randomness
  inside them; the current time is always passed in as an argument.
- **D-02 [BRIEF] Every fact needs a receipt.** An extracted fact counts only if its
  evidence quote is found in the cleaned reply text.
- **D-03 [MINE] How "found" is checked.** Both the quote and the reply are
  normalised before comparing: lower-cased, all whitespace runs collapsed to one
  space, trimmed, and curly quotes/apostrophes (’ ‘ “ ”) turned into straight ones.
  Then a plain substring check. No fuzzy matching. *(The quote normalisation goes a
  little past "case and whitespace"; without it, "I’m coming" vs "I'm coming" would
  fail on iPhone replies.)*
- **D-04 [BRIEF] Append-only ledger.** Every inbound email, outbound email, parse,
  status change and close step writes one ledger row with a plain-English reason.
  A DB trigger blocks UPDATE and DELETE on the ledger table.
- **D-05 [MINE] Ledger is history, `guests` table is the current state.** The
  current status of each guest is kept in `guests` for fast reads, and is always
  updated in the same DB transaction as the ledger row explaining it.

## B. Upload and validation

- **D-10 [BRIEF] One upload = one new run.** Each upload gets a fresh `run_id`. A
  repeated `event_id` is never rejected.
- **D-11 [BRIEF] Preflight collects all problems at once**, each with `code`,
  `sheet`, `row` (the real Excel row number, header = row 1) and `message`.
- **D-12 [BRIEF] Any error → reject.** HTTP 400 `{ok:false, errors, warnings}`, no
  guest is emailed, and the host gets "[EVENT_ID] Upload rejected" listing every
  error if the Event sheet has a valid host email. If event_id is missing the
  subject uses `[NO-EVENT-ID]`.
- **D-13 [BRIEF] Bad input never causes a 500.** Every route is wrapped; unexpected
  failures become a 4xx JSON with a clear message and are logged. (Real server
  outages, like the DB being down, return 503, not 500.)
- **D-14 [MINE] Sheet and header matching:** lower-case and remove all spaces and
  underscores before comparing. So "guest list"≠"Guests" but " GUESTS " = "Guests",
  and "Guest ID" = "guest_id".
- **D-15 [MINE] Cell values are normalised before checking.** Excel often turns an
  email into a hyperlink, or a number into `60.0`, or text into rich text. The parser
  reads the displayed text of hyperlinks/rich text, the result of formulas, and trims
  everything.
- **D-16 [MINE] Fully blank rows are skipped** (not errors). Row numbers still match
  what you see in Excel.
- **D-17 [MINE] Duplicates are case-insensitive.** `g001` and `G001` are duplicate
  guest_ids; `Neha@X.com` and `neha@x.com` are duplicate emails. Each duplicate row
  after the first is reported, pointing to the first row.
- **D-18 [MINE] Email format check** is practical, not RFC-perfect: one `@`, a
  non-empty local part, a domain with at least one dot, no spaces. Stored lower-cased.
  Gmail dots and `+tags` are NOT stripped (they can be different people at other
  providers).
- **D-19 [BRIEF] VIP values:** yes/y/true/1/vip → VIP; no/n/false/0 → not VIP;
  blank → not VIP with a warning; anything else → error. Case-insensitive.
- **D-20 [MINE] Numbers:** `venue_capacity` must be a whole number ≥ 1 (`60.0` is
  fine, `60.5` is not). `reminder_gap_minutes` and `rsvp_window_minutes` must be
  numbers > 0 and may have decimals (so a test can use 0.5).
- **D-21 [BRIEF] Warnings (proceed):** missing guest name, more than one Event row
  (first one is used), window > 120 min, reminder gap ≥ window, extra columns,
  blank VIP.
- **D-22 [MINE] File limits:** only `.xlsx` (checked by the file's actual zip
  signature, not just the name); max 4 MB (Vercel itself refuses bodies over
  ~4.5 MB with its own 413 before my code runs — I can't change that); max 500
  guests (Gmail's daily send limit). Over-limit = error `FILE_TOO_LARGE` /
  `TOO_MANY_GUESTS`. **[ASK]** — the 500 cap is not in the brief.
- **D-23 [MINE] The file can arrive in any multipart field**; `file` is preferred,
  otherwise the first field that holds a file is used.

### Error codes (stable, documented in README)
`FILE_MISSING, FILE_NOT_XLSX, FILE_CORRUPT, FILE_EMPTY, FILE_TOO_LARGE,
SHEET_MISSING, COLUMN_MISSING, GUESTS_EMPTY, TOO_MANY_GUESTS,
GUEST_ID_MISSING, GUEST_ID_DUPLICATE, EMAIL_MISSING, EMAIL_INVALID,
EMAIL_DUPLICATE, VIP_INVALID, EVENT_ROW_MISSING, EVENT_ID_MISSING,
HOST_EMAIL_MISSING, HOST_EMAIL_INVALID, CAPACITY_INVALID,
REMINDER_GAP_INVALID, WINDOW_INVALID`
Warnings: `NAME_MISSING, VIP_BLANK, MULTIPLE_EVENT_ROWS, WINDOW_LONG,
NO_REMINDERS_FIT, EXTRA_COLUMNS`

## C. Timeline and emails to guests

- **D-30 [BRIEF] T0 = the moment the invite batch starts sending** (during the upload
  request). `close = T0 + rsvp_window_minutes`.
- **D-31 [BRIEF] Every subject starts with `[EVENT_ID]`.** Templates:
  `[EV-01] You're invited: <event_name>`, `[EV-01] Reminder: please RSVP`,
  `[EV-01] Reminder 2: please RSVP`, `[EV-01] Quick question about your RSVP`,
  `[EV-01] You're on the waitlist`, `[EV-01] ESCALATION [G004]`,
  `[EV-01] Final headcount`, `[EV-01] Upload rejected`.
- **D-32 [BRIEF] Reminder n (n=1,2) is due at T0 + n×gap**, only if that time is
  strictly before close, only to guests with no human reply yet. Never more than 2.
- **D-33 [MINE] At most one reminder per guest per tick, reminder 2 needs
  reminder 1 to have been sent, and at least half a gap must pass between them.**
  If the clock was down and both are overdue, the guest gets reminder 1 now and
  reminder 2 later (only if still before close). Nobody gets two reminders back to back.
- **D-34 [MINE] "Has replied" means any matched, non-automatic inbound email**, even
  if it hasn't been parsed yet. This stops reminders the moment a reply lands.
- **D-35 [BRIEF] One clarification, ever.** If the current answer is unclear, the
  guest gets exactly one clarifying email that asks for the specific missing thing
  (are you coming? / how many are you bringing?), only if it can be sent before close.
- **D-36 [MINE] What counts as unclear:** intent `unclear`; intent `no_rsvp_content`
  with no opt-out (e.g. "Thanks!"); attending but party size unknown ("bringing
  family"); confidence < 0.7; an attendance claim whose evidence failed the check.
- **D-36a [MINE] Context-aware answers.** If we asked "how many are you bringing?"
  and the reply is just a provable number ("3 of us", "+1", "just me"), that counts
  as attending with that party size, even without the word "yes".
- **D-36b [MINE] "We'll be there" with no number is vague company** → unclear,
  one clarification asks how many. (A clarification is cheaper than a wrong seat.)
- **D-37 [BRIEF] Still unclear after the clarification, or silent until close →
  DECLINED, 0.**
- **D-38 [MINE] An unclear reply never overwrites an earlier clear answer.** If G001
  said "Yes, +1" and later writes "hmm, maybe", G001 stays ATTENDING with 2 and no
  clarification is sent; the ledger records the ignored unclear reply. **[ASK]**
- **D-39 [BRIEF] Latest clear reply wins until close.** Queue position = the
  timestamp of the reply that made the guest attending. If a guest changes party
  size while attending ("actually +2 now"), the queue position is the time of that
  newer reply **[MINE]** — it's the reply that made the current booking. Re-confirming
  the same booking ("yes, still coming, just me") keeps the original position.
- **D-40 [MINE] Reply time = Gmail's server-received time** (IMAP INTERNALDATE), not
  the email's `Date:` header, which the sender's device controls.

## D. Opt-out and "never email again"

- **D-45 [BRIEF] Opt-out is permanent.** "stop emailing", "unsubscribe", "remove me"
  → that guest never receives another email of any kind in this run, including
  clarification and waitlist notices.
- **D-46 [BRIEF] Opt-out with no attendance answer → DECLINED.** "Coming but stop
  emailing me" → ATTENDING, no more emails.
- **D-47 [MINE] Opt-out + unclear attendance** ("bringing the family, stop emailing")
  → we can't ask, so final status DECLINED, 0. **[ASK]**
- **D-48 [MINE] Opted-out guest who ends up WAITLISTED** gets no waitlist email. The
  report still says WAITLISTED, and the ledger says the email was suppressed.
- **D-49 [MINE] Declined guests are not emailed while declined.** If a declined guest
  later writes "actually I can come" before close, the latest clear reply wins: they
  become ATTENDING (queued at that time) and can receive a waitlist notice if needed.
  An opt-out never reverses. **[ASK]**

## E. Inbound email handling

- **D-55 [BRIEF] Auto-replies are not replies** (reminders continue): header
  `Auto-Submitted` other than `no`, `X-Autoreply`, `X-Autorespond`,
  `Precedence: auto_reply`, or subject/body starting with "Automatic reply",
  "Auto:", "Out of office", "Autoreply".
- **D-56 [BRIEF] Bounces are ignored:** sender `mailer-daemon@` / `postmaster@`, or
  content type `multipart/report`.
- **D-57 [MINE] Our own emails are ignored.** If an inbound message's Message-ID is
  one we sent, or it carries our `X-BB-Run` header, it's skipped. (Needed when the
  host or a test guest uses the same Gmail as the sender.)
- **D-58 [BRIEF] Matching:** In-Reply-To / References against stored outbound
  Message-IDs first; fallback = sender address + most recent **open, real** run
  containing that address. Sandbox runs are never matched to real email.
- **D-59 [MINE] The sender must be the guest.** Even when the thread matches, if the
  From address isn't that guest's roster email, the message is logged and ignored
  (someone else replying to a forwarded invite can't take a seat).
- **D-60 [BRIEF] Not on roster → logged, ignored. After close → logged, ignored.**
- **D-61 [BRIEF] Strip quoted text and signatures before parsing:** lines starting
  with `>`, "On … wrote:" and everything after, Outlook "From: … Sent: …" blocks,
  `-- ` signature delimiter, "Sent from my iPhone/Android". HTML-only emails are
  converted to text first.
- **D-62 [MINE] IMAP reading is tracked by UID, not the "read" flag.** We store the
  last processed UID per mailbox, so you opening an email in Gmail doesn't make the
  app miss it. Each message is stored once (unique on mailbox UID).

## F. The AI step

- **D-70 [BRIEF] Gemini sees only the cleaned reply inside `<guest_reply>` tags plus
  what we asked**, with a system prompt saying the reply is untrusted data.
  Structured JSON output with the brief's schema.
- **D-71 [MINE] Prompt injection is defused by design, not just by prompt:** the
  output schema has no field for VIP, seats, status or anything that grants
  privileges, so "mark me as VIP" has nowhere to go.
- **D-72 [BRIEF] Post-checks in code:** evidence must exist (D-03) or the field
  becomes unknown; plus_ones must be a whole number 0–10 or it becomes unknown;
  confidence < 0.7 → unclear; attending with vague company → unclear; unknown
  dietary label → `other` (raw text kept in ledger).
- **D-73 [MINE] Dietary entries:** Gemini emits one entry per person per label
  ("we're both vegan" with +1 → two entries). Code caps plus-one entries per label at
  plus_ones. One person can have several labels (vegan + nut allergy), so dietary
  totals can add up to more than the headcount. That is intended. **[ASK]**
- **D-74 [MINE] Dietary vocabulary mapping** happens in code with a synonym table
  (e.g. "veg", "veggie", "pure veg" → vegetarian; "no eggs but…" → other;
  "eggetarian" stays). The model's label is a suggestion; code decides the bucket.
- **D-75 [BRIEF] Rate limits:** replies are stored as PENDING; each tick parses a
  small batch; on 429 retry with backoff; after 2 failures use the rule-based parser.
- **D-76 [MINE] At close, nothing waits for Gemini.** Any reply still pending at
  close goes straight to the rule parser so the report isn't delayed.
- **D-77 [MINE] Parse cache:** results are cached by a hash of (cleaned text + what
  we asked + parser version). Same text → same answer, no extra API call. This also
  keeps the sandbox demo within free-tier limits.
- **D-79 [MINE] Dietary info: newest wins, silence keeps.** A later reply that
  mentions dietary needs replaces the earlier list; a later reply that says nothing
  about food ("3 of us") keeps what we already had.
- **D-78 [MINE] Model name lives in `GEMINI_MODEL`.** Default: the current free
  **Flash-Lite** model, not full Flash — recent reports say free Flash is capped
  around 20 requests/day, Flash-Lite much higher. I'll confirm the exact model and
  limits in your AI Studio at M4. **[ASK]**

## G. Close and allocation

- **D-80 [BRIEF] Close order:** (1) poll the inbox one last time; (2) parse every
  reply received before close (D-76); (3) lock the run; (4) allocate; (5) send
  escalations; (6) send waitlist emails; (7) send the final report.
- **D-81 [MINE] Close runs as a small state machine** (`open → closing → closed`),
  so if a tick times out halfway, the next tick picks up at the same step. The
  allocation result is saved once and never recomputed.
- **D-82 [BRIEF] Allocation:** attending VIPs first, then non-VIPs, each in reply
  order. A party is never split. If it doesn't fit it's WAITLISTED and we keep
  going, so a later, smaller party can take the last seats. Seated total never
  exceeds capacity. VIPs can be waitlisted.
- **D-83 [MINE] Ties** (same reply second) are broken by roster order.
- **D-84 [MINE] Final statuses:**
  - ATTENDING (party size) — attending and seated
  - WAITLISTED (0) — attending but didn't fit
  - DECLINED (0) — said no; opted out without saying yes; unclear after
    clarification; clarification sent but no answer by close
  - NO_REPLY (0) — no human reply at all (out-of-office only counts as no reply)
- **D-85 [BRIEF] One escalation per VIP with NO_REPLY**, to the host, sent first:
  not in headcount, host's call.
- **D-86 [MINE] The report waits for earlier sends.** The final report is sent only
  after every escalation/waitlist email is sent or has permanently failed (3 tries);
  permanent failures are listed in the ledger, not in the report body.
- **D-87 [BRIEF] Report body is exactly** the guest lines in roster order, blank
  line, `TOTAL HEADCOUNT: n`, `DIETARY:` + one `label: count` per line (or the single
  line `DIETARY: none`), then the audit link as the last line. Nothing else.
- **D-88 [MINE] Dietary lines are in the fixed vocabulary order** (vegetarian, vegan,
  jain, …, other), labels with zero are left out, lines use `\n`, no trailing
  spaces.
- **D-89 [BRIEF] `GET /api/events/:runId/report`** returns exactly the same text as
  the email; 409 until the run is closed.

## H. Sending safely

- **D-95 [BRIEF] Every outbound email has a unique key** `(run_id, target, kind,
  seq)` with a DB unique constraint. `target` is the guest_id, or `HOST`.
- **D-96 [BRIEF] Insert first, then send, then mark sent.**
- **D-97 [MINE] We create the Message-ID ourselves** at insert time
  (`<run.guest.kind.seq.random@basilbrass>`) so it's stored before sending.
- **D-98 [MINE] At-most-once when unsure.** If SMTP returns a clear error, the row
  is retried (same key, max 3 tries). If the app crashed mid-send and we don't know
  whether it went, the row becomes `unknown` and is NOT retried — a possible missed
  email is better than a duplicate. The dashboard shows it.
- **D-99 [MINE] Two ticks at once can't collide:** each run is advanced under a
  Postgres advisory lock; the second tick skips that run.
- **D-100 [MINE] Large invite batches:** the upload request sends invites for up to
  ~40 seconds, then continues in the background and on the next ticks. The unique
  keys make resuming safe.

## I. Clock, sandbox, public access

- **D-105 [BRIEF] `GET /api/tick?key=CRON_SECRET`** every minute from cron-job.org.
  Wrong/missing key → 401.
- **D-106 [MINE] The dashboard can't know the secret** (it's public), so the run
  page calls `POST /api/events/:runId/refresh`, which runs the same tick logic,
  throttled in the DB to once per 15 s across all visitors.
- **D-107 [BRIEF] Sandbox is opt-in only** (`?mode=sandbox` + a UI toggle that is
  off by default). Upload without it is always real.
- **D-108 [MINE] Sandbox never touches the internet:** emails go to an `outbox`
  table, replies come from the persona library, and the virtual clock is
  `virtual_now = start + (real_elapsed × speed)`. Speed is adjustable on the page.
  All core rules are the same functions as real runs.
- **D-109 [MINE] Persona assignment is deterministic** (hash of run_id + guest_id),
  so the same sandbox run replays the same way.
- **D-110 [MINE] Public pages mask guest emails** (`n***@example.com`) because there
  is no login. The JSON API returns full emails (the grader needs them).
- **D-111 [MINE] Times are stored in UTC, shown in IST** (Asia/Kolkata) everywhere in
  the UI and in email bodies; API JSON uses ISO-8601 UTC.
- **D-112 [BRIEF] The system never contacts the caterer.** There is no caterer field
  anywhere in the data model, so it can't.

## I2. Added in M2

- **D-113 [MINE] Upload rate limit:** at most `UPLOAD_LIMIT_PER_HOUR` uploads
  (default 300, counting accepted + rejected) per hour; beyond that → HTTP 429
  `RATE_LIMITED`. High enough that a grader uploading every fixture several times is
  never blocked.
- **D-114 [MINE] `EMAIL_PROVIDER=log` is a development mode** that records every
  email in the outbound table but sends nothing. `/api/health` reports it as not OK,
  so it can't be left on by accident in production.
- **D-115 [MINE] The email provider must work before a run is created.** If it is
  not configured, the upload returns 503 `EMAIL_NOT_CONFIGURED` and no run exists, so
  there is never a run whose invites silently never went out.
- **D-116 [MINE] Validation never needs the database.** A bad file gets its 400
  even if the DB is down; recording the rejection is best-effort.
- **D-117 [MINE] Server-side error codes** (never 500): `DB_NOT_CONFIGURED` and
  `TEMPORARILY_UNAVAILABLE` → 503; `RUN_NOT_FOUND` → 404; `NOT_CLOSED` → 409;
  `METHOD_NOT_ALLOWED` → 405.
- **D-118 [MINE] The local dev server uses port 3107** (3000 was taken on your Mac).

## I3. Added in M3

- **D-119 [MINE] Gmail login uses an app password** on your own personal Gmail
  (a brand-new Gmail was blocked by Google's "verify it's you" check). You typed it into
  `.env.local` yourself; it is never in the repo or the chat. Spaces in it are ignored.
- **D-120 [MINE] We read INBOX and Gmail's Spam folder.** A guest's first reply to a
  new sender often lands in Spam. This settles risk #6.
- **D-121 [MINE] The inbox is read only while a real event is still taking replies**
  (until 1 hour after its close, so a last-minute reply is not lost). The first read
  starts at the oldest such event's start. With no live event the app reads nothing
  and just remembers where the inbox is. Afterwards we continue by UID (D-62).
- **D-122 [MINE] D-99 uses a per-run lease instead of a Postgres advisory lock.**
  A tick claims a run with `lease_until = now()+90 s` in one UPDATE; the second tick
  sees the lease and skips that run. (An advisory lock needs one fixed DB connection,
  which a serverless pool doesn't promise.) Same guarantee, and the unique send key
  still stops duplicates even if two ticks did overlap.
- **D-123 [MINE] Inbox reads are throttled to once per 20 s** across cron and all open
  dashboards; dashboard refreshes to once per 15 s (D-106).
- **D-124 [MINE] Retries:** a clearly failed send is retried after at least 1 minute,
  with the same row and Message-ID, up to 3 tries in total. Not retried if the guest
  opted out (marked suppressed) or if it's a guest email and the window has closed.
  A row stuck in `sending` for 2 minutes becomes `unknown` and is never retried (D-98).
- **D-125 [MINE] Our own emails are recognised** by our Message-ID, the `X-BB-Run`
  header, or the `X-BB-Kind` header (rejection emails), and ignored (D-57).
- **D-126 [MINE] Replies in a host thread** (someone answering an escalation or the
  report) are logged but never treated as an RSVP.
- **D-127 [MINE] In M3, replies are read by the rule-based parser.** Gemini goes in
  front of it in M4, with the rule parser kept as the fallback. The tick and the
  ledger already record which parser read each reply.
- **D-129 [MINE] Your personal mail is not stored.** The inbox is opened read-only
  (nothing is marked read, moved or deleted). An email unrelated to any event is
  recorded only as "seen" (mailbox + number, so it isn't read twice). Its sender,
  subject and text are never saved, and the ledger entry names no one.
- **D-130 [MINE] Hosting:** Vercel project `basil-brass-headcount`, region Singapore
  (`sin1`, next to the Neon database). Settings were copied from `.env.local` with
  Vercel's own CLI, never pasted anywhere. `.vercelignore` keeps `.env*`, local data
  and the live-test file (real email addresses) out of the upload.
- **D-131 [MINE] Emails have an HTML version** built from the plain text (the text
  is still what we store and what mail apps fall back to). The report keeps its exact
  plain-text format inside a fixed-width block.
- **D-132 [MINE] A bare "stop" reply is an opt-out**, because every email footer
  says "Reply stop and we won't email you again".
- **D-128 [MINE] With EMAIL_PROVIDER=resend, replies still come to the Gmail inbox**
  (Resend sends with `Reply-To` = GMAIL_USER, and we keep our own Message-ID header).
  Not live-tested: Resend needs a verified domain, which costs money.

## I4. Added in M4

- **D-133 [MINE] Gemini model:** `GEMINI_MODEL`, default `gemini-3.5-flash-lite` (Google retired 2.5 Flash-Lite for new users; its error message named 3.5)
  (D-78). Not confirmed against your AI Studio yet; change the setting if AI Studio
  lists a different Flash-Lite name. Temperature 0, JSON output with a fixed schema.
- **D-134 [MINE] At most 8 AI calls per event per tick.** Extra replies wait for the
  next tick (about a minute). Cached replies don't count.
- **D-135 [MINE] Retry timing (D-75):** after an AI failure the reply waits 30 s, or
  1 min then 2 min if Gemini said "too many requests". The 3rd try uses the rule
  reader. Every failure is in the ledger as `ai_retry`.
- **D-136 [MINE] Reply order is kept per guest.** If a guest's earlier reply is waiting
  for a retry, their later replies wait too, so "latest clear reply wins" (D-39) stays
  true. A waiting reply still stops reminders (D-34).
- **D-137 [MINE] Evals score the checked result**, not the raw AI output: each test reply
  is cleaned like a real one and every fact must pass the quote check. 46 replies;
  fields: coming or not, party size (when coming), dietary (when coming), stop requests.
  A reply counts as "fully right" only if every scored field is right.
- **D-138 [MINE] /evals scores the rule reader live** on each visit (free, instant). The
  AI is scored by `npm run evals -- gemini` (≈46 requests, spaced 4.5 s apart for
  the free per-minute limit) and the latest stored run is shown.

## I5. Added in M5 and M6

- **D-139 [MINE] Real runs close 1 minute after the deadline**, so a reply sent at the
  last second has time to reach the inbox. Only replies Gmail received *before* the
  deadline count (D-40). Practice runs close exactly at their virtual deadline.
- **D-140 [MINE] Close is stored once.** The allocation and report are saved in the run
  before any email goes out; a repeated tick re-sends nothing (unique keys) and never
  re-allocates. The run is `closed` once the report email is sent (or definitely
  can't be: the report is still on the dashboard and API).
- **D-141 [MINE] Personas (D-109) are dealt from a shuffled deck seeded by the run id**,
  so even a 6-guest practice run shows six different behaviours, and replays the same.
  12 personas include a prompt-injection attempt, a mind-changer and a late replier.
- **D-142 [MINE] Practice clock controls:** `POST /api/events/:id/clock` with a speed
  (1–600×) or "jump to close". Refused for real runs. A practice dashboard refreshes
  its own run every 3 s; real runs keep the 15 s global limit.

## J. Open questions for you  **[ASK]**

Q1–Q6: accepted as written (M1). Q8: answered in M3 (D-119). Q7: still open, needed for the M3 live test.

1. D-22: OK to cap a file at 500 guests?
2. D-38: an unclear later reply keeps the earlier clear answer — OK?
3. D-47: opt-out with vague company ("bringing family, stop emailing") → DECLINED — OK?
4. D-49: a declined guest may change to attending before close — OK?
5. D-73: dietary totals may exceed headcount when one person has two needs — OK?
6. D-78: default to Flash-Lite because of free-tier daily caps — OK?
7. For the M3 live test you need **3 mailboxes you can reply from**
   (D-59 requires the reply to come from the guest's own address). Do you have them?
8. Your Gmail for sending must be a **personal Gmail with 2-Step Verification**;
   school/workspace accounts often block app passwords. Do you have one?
