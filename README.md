# Basil & Brass Headcount

An RSVP agent for an events agency. The host uploads one Excel file; the app emails every guest,
sends reminders, reads free-text replies with Gemini (**AI reads, code decides**: every fact needs
a quote from the reply), enforces the seating rules, and at close emails the host a final
headcount with a receipt for every seat. It never contacts the caterer.

**Live:** https://basil-brass-headcount-xi.vercel.app · **Demo video (2 min):** [/demo](https://basil-brass-headcount-xi.vercel.app/demo) · **Code:** https://github.com/krishhemani-source/basil-brass-headcount · **Accuracy:** [/evals](https://basil-brass-headcount-xi.vercel.app/evals) · **Status:** [/api/health](https://basil-brass-headcount-xi.vercel.app/api/health)

> **Trying it quickly?** No setup needed: keep the event dashboard open and it moves the clock forward by itself
> (reminders, reading replies, closing). For a full event in about a minute, choose **Practice run** on the home page.
> The every-minute cron (cron-job.org → `/api/tick`) is only needed for live events nobody is watching.

## How it works

1. **Upload** (`POST /api/events`): the file is validated (exact error codes, row numbers). A bad file
   gets a 400 and the host is emailed the list of problems. A good file creates a run and sends invites at once.
2. **Tick** (`GET /api/tick?key=CRON_SECRET`, every minute from cron-job.org; an open dashboard also nudges it):
   - reads Gmail (INBOX + Spam) over IMAP, matches each reply by thread headers, then by sender address;
   - ignores auto-replies, bounces, our own emails, strangers, wrong senders and late replies;
   - Gemini reads each reply into facts + quotes; code checks every quote and decides;
   - sends reminders (max 2) and one clarification when a reply is unclear.
3. **Close**: last replies are read, the run is locked, seats are allocated (VIPs first, then reply
   order, whole parties only), then emails go out in order: VIP escalations → waitlist → final report.

Safety: the ledger is append-only (a DB trigger rejects UPDATE/DELETE); every email has a unique key
`(run_id, target, kind, seq)` so nothing is ever sent twice; insert → send → mark sent; a send that
might have gone out is marked `unknown` and never retried.

**Practice run** ("time machine", opt-in only): simulated guests with 12 personas reply on a sped-up
clock (1–600×). Nothing is emailed; everything goes to the in-app outbox. Same rules, same code.

## API

| Method | Path | Notes |
|---|---|---|
| POST | `/api/events` | multipart `.xlsx` in `file`. `?mode=sandbox&speed=30` for a practice run. 201 / 400 / 429 / 503 |
| GET | `/api/events/:runId` | full status JSON (guests, outbox, ledger) |
| GET | `/api/events/:runId/report` | exact report text; **409 until closed** |
| GET | `/api/tick?key=…` | 401 without the right key |
| GET | `/api/health` | database, Gmail send + inbox, cron secret, Gemini key |
| GET | `/api/template` | the Excel template |

## Run it locally

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run migrate              # creates the tables in Neon
npm run dev                  # http://localhost:3107
```

No accounts at all? `npm run dev:local` uses an in-process Postgres and logs emails instead of sending.

Useful checks: `npm test` (237 tests) · `npm run typecheck` · `npm run email:check` · `npm run gemini:check` ·
`npm run evals` (rules) · `npm run evals -- gemini` (AI, ~46 requests) · `npm run fixtures:check`.

## Environment (`.env.local`, never committed)

`DATABASE_URL` (Neon pooled) · `CRON_SECRET` · `EMAIL_PROVIDER` (`gmail` | `resend` | `log`) · `GMAIL_USER` ·
`GMAIL_APP_PASSWORD` · `RESEND_API_KEY` / `RESEND_FROM` (optional) · `GEMINI_API_KEY` · `GEMINI_MODEL`
(default `gemini-3.5-flash-lite`) · `APP_BASE_URL` · `UPLOAD_LIMIT_PER_HOUR` · `MESSAGE_ID_DOMAIN`.

## Deploy (Vercel)

1. `npx vercel link`, add the variables above to Production, `npx vercel deploy --prod`.
2. **Deployment Protection must be OFF for Production** (Settings → Deployment Protection), or graders see a login page.
3. cron-job.org → new job → URL `https://<your-app>/api/tick?key=<CRON_SECRET>` → every 1 minute.

## Where things are

`lib/core/` pure rules (validator, scheduler, allocator, report, evidence check, rule parser, personas) ·
`lib/engine/` upload, tick, close, sandbox, send queue · `lib/email/` Gmail/Resend/IMAP · `lib/ai/` Gemini ·
`evals/cases.ts` 46 labelled replies · `DECISIONS.md` every rule and why (D-01…).
