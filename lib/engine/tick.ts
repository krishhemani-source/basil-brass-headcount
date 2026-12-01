// The clock. Called every minute by cron-job.org (GET /api/tick?key=...) and, throttled,
// by open dashboards (POST /api/events/:runId/refresh). Every step is safe to repeat.
//   1. sweep: 'sending' rows stuck > 2 min become 'unknown' and are never retried (D-98)
//   2. read Gmail (INBOX + Spam), store + match each message (D-55..D-62)
//   3. for each open real run, under a lease (D-99):
//        a. read pending replies in arrival order and apply them (AI reads, code decides)
//        b. retry clearly-failed sends (max 3 tries, same key + Message-ID)
//        c. send whatever the scheduler says is due (invites, reminders, clarifications)
//   Closing the run (allocation, waitlist, escalations, report) is added in M5.
import { checkParse } from '../core/evidence';
import { applyReply } from '../core/guestState';
import { nextActions } from '../core/scheduler';
import type { Db } from '../db/pool';
import { getRun, ledger, loadGuests, runInfo, saveGuestState, type LoadedGuest, type RunRow } from '../db/repo';
import { getSender, providerName, type EmailSender } from '../email/sender';
import { ingestMessage, type InboundMsg } from './inbound';
import { backoffMs, MAX_AI_FAILURES, parseReply } from './parse';
import { closeRun } from './close';
import { deliverDueReplies, virtualNow } from './sandbox';
import { deliver, MAX_ATTEMPTS, queueAndSend, type SendSummary } from './sendQueue';

export const STUCK_AFTER_MS = 2 * 60_000;
export const RETRY_AFTER_MS = 60_000;
export const LEASE_MS = 90_000;
export const INBOX_EVERY_MS = 20_000;
export const PARSE_BATCH = 50;
export const CLOSE_GRACE_MS = 60_000;
export const AI_PER_TICK = 8; // free-tier friendly: at most 8 AI calls per run per tick

export type InboxReader = (db: Db, ingest: (m: InboundMsg) => Promise<unknown>, deadline: number) => Promise<unknown>;

export interface TickOptions {
  baseUrl: string;
  now?: () => number;
  budgetMs?: number;
  /** null = don't read email. Default: Gmail IMAP when a real provider is configured. */
  inbox?: InboxReader | null;
  sender?: EmailSender;
  onlyRun?: string;
  /** Minimum time between inbox reads across all servers (default 20 s; tests use 0). */
  inboxEveryMs?: number;
}

export interface TickResult {
  ok: true;
  at: string;
  swept_unknown: number;
  inbox: unknown;
  runs: { run_id: string; event_id: string; mode?: string; clock?: string; simulated_replies?: number; skipped?: string; replies_read?: number; replies_waiting?: number; retried?: number; sends?: SendSummary; state?: string }[];
}

async function defaultInbox(): Promise<InboxReader | null> {
  if (providerName() === 'log') return null; // dev mode: no Gmail
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) return null;
  const { readGmail } = await import('../email/imap');
  return readGmail;
}

/** Atomic "at most once every N ms" across all servers, using the throttle table. */
export async function claimThrottle(db: Db, name: string, everyMs: number): Promise<boolean> {
  const rows = await db.query(
    `INSERT INTO throttle (name, last_at) VALUES ($1, now())
     ON CONFLICT (name) DO UPDATE SET last_at = now()
     WHERE throttle.last_at < now() - ($2::numeric * interval '1 millisecond') RETURNING name`,
    [name, everyMs],
  );
  return rows.length > 0;
}

export async function tick(db: Db, opts: TickOptions): Promise<TickResult> {
  const now = opts.now ?? Date.now;
  const deadline = Date.now() + (opts.budgetMs ?? 45_000);
  const result: TickResult = { ok: true, at: new Date(now()).toISOString(), swept_unknown: 0, inbox: null, runs: [] };

  // 1. sweep
  const stuck = await db.query<{ id: string; run_id: string; target: string; kind: string; to_email: string }>(
    `UPDATE outbound SET status='unknown', last_error='send started but never confirmed (crash or timeout); not retried to avoid a duplicate'
     WHERE status='sending' AND COALESCE(last_attempt_at, created_at) < now() - ($1::numeric * interval '1 millisecond')
     RETURNING id, run_id, target, kind, to_email`,
    [STUCK_AFTER_MS],
  );
  for (const s of stuck) {
    await ledger(db, { runId: s.run_id, guestId: s.target === 'HOST' ? null : s.target, kind: 'email_unknown', reason: `${s.kind} → ${s.to_email}: unsure whether it was sent; NOT retried (D-98: a missed email beats a duplicate)`, data: { outbound_id: s.id } });
  }
  result.swept_unknown = stuck.length;

  // 2. inbox
  const inbox = opts.inbox === undefined ? await defaultInbox() : opts.inbox;
  if (inbox && (await claimThrottle(db, 'imap', opts.inboxEveryMs ?? INBOX_EVERY_MS))) {
    try {
      result.inbox = await inbox(db, (m) => ingestMessage(db, m), deadline - 10_000);
    } catch (e) {
      result.inbox = { error: (e as Error).message.slice(0, 200) };
      await ledger(db, { runId: null, kind: 'imap_error', reason: `could not read the inbox: ${(e as Error).message.slice(0, 200)}` });
    }
  } else result.inbox = inbox ? 'skipped (read less than 20 s ago)' : 'off (EMAIL_PROVIDER=log or Gmail not configured)';

  // 3. runs
  const runs = await db.query<{ id: string; event_id: string }>(
    `SELECT id, event_id FROM runs WHERE state IN ('sending_invites','open','closing') ${opts.onlyRun ? 'AND id = $1' : ''} ORDER BY t0`,
    opts.onlyRun ? [opts.onlyRun] : [],
  );
  for (const r of runs) {
    if (Date.now() > deadline) {
      result.runs.push({ run_id: r.id, event_id: r.event_id, skipped: 'out of time; next tick' });
      continue;
    }
    const leased = await db.query(
      `UPDATE runs SET lease_until = now() + ($2::numeric * interval '1 millisecond') WHERE id=$1 AND (lease_until IS NULL OR lease_until < now()) RETURNING id`,
      [r.id, LEASE_MS],
    );
    if (!leased.length) {
      result.runs.push({ run_id: r.id, event_id: r.event_id, skipped: 'another tick is working on this run' });
      continue;
    }
    try {
      result.runs.push(await advanceRun(db, r.id, { ...opts, now, deadline }));
    } finally {
      await db.query('UPDATE runs SET lease_until = NULL WHERE id=$1', [r.id]);
    }
  }
  return result;
}

async function advanceRun(db: Db, runId: string, o0: TickOptions & { now: () => number; deadline: number }) {
  const run = (await getRun(db, runId)) as RunRow;
  const sb = run.mode === 'sandbox';
  // Practice runs have their own faster clock (D-108); everything else is identical.
  const clockNow = sb ? () => virtualNow(run, o0.now()) : o0.now;
  let stepNow = clockNow();
  const o = { ...o0, now: () => stepNow };
  const vAt = (t: number) => (sb ? t : null);
  const out: TickResult['runs'][number] = { run_id: runId, event_id: run.event_id, mode: run.mode, clock: new Date(o.now()).toISOString() };
  const info = runInfo(run);
  const sender = sb ? await getSender('sandbox') : (o.sender ?? (await getSender('real')));
  if (run.state === 'closing') {
    // a previous tick started closing: just finish it (sends are idempotent)
    const c = await closeRun(db, run, sender, { baseUrl: o.baseUrl, deadline: o.deadline, virtualNow: vAt(o.now()) });
    out.state = c.state;
    return out;
  }

  // A practice clock can jump minutes per refresh, so it steps through every due moment in order
  // (each simulated reply, each reminder time): it never skips over one. A real run has one step: now.
  const finalNow = stepNow;
  const steps = sb ? await practiceSteps(db, run, info, finalNow) : [finalNow];
  out.replies_read = 0;
  out.replies_waiting = 0;
  out.simulated_replies = sb ? 0 : undefined;
  for (const at of steps) {
  stepNow = at;
  const pastClose = o.now() >= info.closeAt;

  // a. replies, oldest first
  const guests = new Map((await loadGuests(db, runId)).map((g) => [g.guestId, g]));
  if (sb) out.simulated_replies! += await deliverDueReplies(db, run, guests, o.now());
  for (let batch = 0; batch < (pastClose ? 20 : 1); batch++) {
  const pending = await db.query<{ id: string; guest_id: string; clean_text: string | null; received_at: Date; parse_attempts: number; next_parse_at: Date | null }>(
    `SELECT id, guest_id, clean_text, received_at, parse_attempts, next_parse_at FROM inbound WHERE run_id=$1 AND parse_status='pending' ORDER BY received_at, id LIMIT ${PARSE_BATCH}`,
    [runId],
  );
  const blocked = new Set<string>(); // a guest's later replies wait for their earlier one (order matters, D-39)
  let aiCalls = 0;
  for (const p of pending) {
    const g = guests.get(p.guest_id);
    if (!g) continue;
    if (blocked.has(p.guest_id)) {
      out.replies_waiting++;
      continue;
    }
    const text = p.clean_text ?? '';
    const asked = g.sends.clarify ? g.clarifyAsk : null;
    const waitingForRetry = p.next_parse_at !== null && new Date(p.next_parse_at).getTime() > Date.now();
    const tooManyAi = aiCalls >= AI_PER_TICK;
    // D-76: once the window has closed nothing waits for the AI; D-75: after 2 AI failures, rules.
    const forceRules = pastClose || p.parse_attempts >= MAX_AI_FAILURES;
    if (!forceRules && (waitingForRetry || tooManyAi)) {
      blocked.add(p.guest_id);
      out.replies_waiting++;
      continue;
    }
    const why = pastClose ? 'window closed: not waiting for the AI (D-76)' : p.parse_attempts >= MAX_AI_FAILURES ? `AI failed ${p.parse_attempts} times (D-75)` : undefined;
    const result = await parseReply(db, text, asked, { forceRules, why });
    if ('failed' in result) {
      aiCalls++;
      const attempts = p.parse_attempts + 1;
      const wait = backoffMs(attempts, result.rateLimited);
      await db.query(`UPDATE inbound SET parse_attempts=$2, next_parse_at=now() + ($3::numeric * interval '1 millisecond') WHERE id=$1`, [p.id, attempts, wait]);
      await ledger(db, {
        runId, guestId: g.guestId, kind: 'ai_retry',
        reason: `AI could not read the reply (attempt ${attempts}${result.rateLimited ? ', rate-limited' : ''}): ${result.error.slice(0, 160)}. ${attempts >= MAX_AI_FAILURES ? 'Next try uses the rule-based reader.' : `Retrying in ${Math.round(wait / 1000)} s.`}`,
        data: { inbound_id: p.id },
      });
      blocked.add(p.guest_id);
      out.replies_waiting++;
      continue;
    }
    if (result.parser === 'gemini' && !result.cached) aiCalls++;
    const parsed = result;
    const { parse, dropped } = checkParse(parsed.raw, text);
    const at = new Date(p.received_at).getTime();
    const { guest, notes } = applyReply(g, parse, at);
    await db.tx(async (q) => {
      const claimed = await q.query(`UPDATE inbound SET parse_status='done', parse_attempts=parse_attempts+1 WHERE id=$1 AND parse_status='pending' RETURNING id`, [p.id]);
      if (!claimed.length) return; // someone else already did it
      await saveGuestState(q, runId, guest);
      await q.query('INSERT INTO parses (inbound_id, parser, model, raw_output, checked, dropped) VALUES ($1,$2,$3,$4,$5,$6)', [
        p.id, parsed.parser, parsed.model, JSON.stringify(parsed.raw), JSON.stringify(parse), JSON.stringify(dropped),
      ]);
      const facts = [
        `intent ${parse.intent}`,
        parse.plusOnes !== null ? `+${parse.plusOnes}` : null,
        parse.dietary.length ? `dietary: ${parse.dietary.map((d) => `${d.person === 'guest' ? 'guest' : '+1'} ${d.label}`).join(', ')}` : null,
        parse.optOut ? 'asked to stop emails' : null,
      ].filter(Boolean);
      await ledger(q, {
        runId, guestId: g.guestId, kind: 'reply_parsed',
        reason: `read by ${parsed.parser === 'gemini' ? 'AI' : 'rules'}${parsed.model ? ` (${parsed.model}${parsed.cached ? ', cached' : ''})` : ''}${parsed.parser === 'rules' && parsed.note ? ` [${parsed.note}]` : ''}: ${facts.join('; ')}${dropped.length ? `. Dropped (no proof in the reply): ${dropped.map((d) => `${d.field} — ${d.reason}`).join('; ')}` : ''}`,
        data: { inbound_id: p.id, dropped },
        virtualAt: vAt(at),
      });
      for (const n of notes) await ledger(q, { runId, guestId: n.guestId ?? g.guestId, kind: n.kind, reason: n.reason, data: n.data, virtualAt: vAt(at) });
    });
    guests.set(g.guestId, { ...(guest as LoadedGuest), excelRow: g.excelRow, finalStatus: g.finalStatus, finalCount: g.finalCount, why: g.why });
    out.replies_read++;
  }
  if (pending.length < PARSE_BATCH) break;
  }

  // D-34: a reply that is stored but not read yet still stops reminders.
  const replied = await db.query<{ guest_id: string; first: Date }>(
    `SELECT guest_id, min(received_at) AS first FROM inbound WHERE run_id=$1 AND disposition='reply' GROUP BY guest_id`,
    [runId],
  );
  for (const r of replied) {
    const g = guests.get(r.guest_id);
    if (g && g.firstHumanReplyAt === null) guests.set(r.guest_id, { ...g, firstHumanReplyAt: new Date(r.first).getTime() });
  }

  // b. retry clear failures (same row, same Message-ID)
  out.retried = 0;
  const failed = await db.query<{ id: string; target: string; kind: string; seq: number; to_email: string; subject: string; body: string; message_id: string }>(
    `SELECT id, target, kind, seq, to_email, subject, body, message_id FROM outbound
     WHERE run_id=$1 AND status='failed' AND attempts < $2 AND COALESCE(last_attempt_at, created_at) < now() - ($3::numeric * interval '1 millisecond') ORDER BY id`,
    [runId, MAX_ATTEMPTS, RETRY_AFTER_MS],
  );
  for (const f of failed) {
    if (Date.now() > o.deadline) break;
    const g = guests.get(f.target);
    const guestKind = f.kind === 'invite' || f.kind === 'reminder' || f.kind === 'clarify';
    if (g?.optedOut) {
      await db.query(`UPDATE outbound SET status='suppressed' WHERE id=$1 AND status='failed'`, [f.id]);
      await ledger(db, { runId, guestId: f.target, kind: 'email_suppressed', reason: `${f.kind} not retried: guest opted out (D-45)` });
      continue;
    }
    if (guestKind && o.now() >= info.closeAt) continue; // too late to matter
    const claimed = await db.query(`UPDATE outbound SET status='sending', attempts=attempts+1, last_attempt_at=now() WHERE id=$1 AND status='failed' RETURNING attempts`, [f.id]);
    if (!claimed.length) continue;
    await deliver(db, sender, run, f.id, { to: f.to_email, subject: f.subject, text: f.body, messageId: f.message_id }, { kind: f.kind, target: f.target, seq: f.seq, reason: `retry ${(claimed[0] as { attempts: number }).attempts} of ${MAX_ATTEMPTS}` }, null);
    out.retried++;
  }

  // c. scheduled sends
  const list = [...guests.values()];
  const planned = nextActions(info, list, o.now());
  const sent = await queueAndSend(db, sender, run, planned, list, { baseUrl: o.baseUrl, deadline: o.deadline, virtualNow: vAt(o.now()) });
  out.sends = out.sends ? { sent: out.sends.sent + sent.sent, skipped_existing: out.sends.skipped_existing + sent.skipped_existing, failed: out.sends.failed + sent.failed, suppressed: out.sends.suppressed + sent.suppressed, stopped_for_time: sent.stopped_for_time } : sent;
  }
  stepNow = finalNow;

  if (run.state === 'sending_invites') {
    const [{ missing }] = await db.query<{ missing: number }>(
      `SELECT count(*)::int AS missing FROM guests g WHERE g.run_id=$1 AND NOT EXISTS (SELECT 1 FROM outbound o WHERE o.run_id=g.run_id AND o.target=g.guest_id AND o.kind='invite')`,
      [runId],
    );
    if (missing === 0) await db.query(`UPDATE runs SET state='open' WHERE id=$1 AND state='sending_invites'`, [runId]);
  }
  // d. close (D-80). Real runs wait a minute so a reply sent at the last second has reached the inbox.
  if (o.now() >= info.closeAt + (sb ? 0 : CLOSE_GRACE_MS) && out.replies_waiting === 0) {
    const fresh = (await getRun(db, runId))!;
    const c = await closeRun(db, fresh, sender, { baseUrl: o.baseUrl, deadline: o.deadline, virtualNow: vAt(o.now()) });
    out.state = c.state;
    return out;
  }
  out.state = (await getRun(db, runId))!.state;
  return out;
}

/** Practice runs: the virtual moments to process this tick, in order, ending at "now". */
async function practiceSteps(db: Db, run: RunRow, info: ReturnType<typeof runInfo>, now: number): Promise<number[]> {
  const due = await db.query<{ at: Date }>(`SELECT DISTINCT due_virtual_at AS at FROM sim_replies WHERE run_id=$1 AND NOT delivered AND due_virtual_at <= $2`, [run.id, new Date(now)]);
  const t = new Set<number>(due.map((d) => new Date(d.at).getTime()));
  for (const n of [1, 2]) {
    const r = info.t0 + n * info.gapMs;
    if (r <= now && r < info.closeAt) t.add(r);
  }
  t.add(Math.min(now, info.closeAt - 1));
  t.add(now);
  return [...t].sort((a, b) => a - b).slice(-40);
}
