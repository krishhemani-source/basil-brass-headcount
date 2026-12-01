// M3 integration: tick + inbound matching + retries, on a real Postgres engine (PGlite),
// with a fake email sender and a fake inbox. Nothing touches the internet.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeDb, migrate, setDb, type Db } from '@/lib/db/pool';
import { setSenderOverride, type EmailSender, type OutgoingEmail } from '@/lib/email/sender';
import { ingestMessage, type InboundMsg } from '@/lib/engine/inbound';
import { tick } from '@/lib/engine/tick';
import { handleUpload } from '@/lib/engine/upload';
import { GET as TICK } from '@/app/api/tick/route';

const MIN = 60_000;
let db: Db;

class FakeSender implements EmailSender {
  name = 'fake';
  sent: OutgoingEmail[] = [];
  failNext = 0;
  async send(m: OutgoingEmail) {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('421 temporary SMTP failure');
    }
    this.sent.push(m);
  }
  async verify() {
    return { ok: true, detail: 'fake' };
  }
}
let sender: FakeSender;

beforeAll(async () => {
  process.env.EMAIL_PROVIDER = 'gmail';
  process.env.CRON_SECRET = 'test-secret-123';
  db = await makeDb('pglite:memory');
  await migrate(db);
  setDb(db);
}, 60_000);

beforeEach(() => {
  sender = new FakeSender();
  setSenderOverride(sender);
});

async function newRun(t0: number) {
  const bytes = new Uint8Array(readFileSync(path.join(import.meta.dirname, '../fixtures/valid.xlsx')));
  const r = await handleUpload(async () => db, { file: { filename: 'valid.xlsx', bytes }, mode: 'real', sandboxSpeed: null, baseUrl: 'https://test.local', now: t0 });
  expect(r.status).toBe(201);
  const runId = (r.body as { run_id: string }).run_id;
  const invites = await db.query<{ target: string; message_id: string; to_email: string }>(`SELECT target, message_id, to_email FROM outbound WHERE run_id=$1 AND kind='invite' ORDER BY target`, [runId]);
  return { runId, invite: Object.fromEntries(invites.map((i) => [i.target, i])) };
}

let uid = 1000;
function msg(p: Partial<InboundMsg> & { from: string; text: string; at: number }): InboundMsg {
  const { from, at, ...rest } = p;
  uid++;
  return {
    source: 'imap', mailbox: 'INBOX', uidvalidity: 1, uid, messageId: `<m${uid}@guest.example>`, inReplyTo: null, references: [],
    fromEmail: from, subject: "Re: [EV-01] You're invited", receivedAt: at, headers: {}, html: null, ...rest,
  };
}
const fakeInbox = (msgs: InboundMsg[]) => async (d: Db, ingest: (m: InboundMsg) => Promise<unknown>) => {
  for (const m of msgs.splice(0)) await ingest(m);
};
const statusOf = async (runId: string, g: string) =>
  (await db.query<{ answer: string; plus_ones: number; opted_out: boolean; clarify_ask: string | null }>('SELECT answer, plus_ones, opted_out, clarify_ask FROM guests WHERE run_id=$1 AND guest_id=$2', [runId, g]))[0];
const kinds = async (runId: string) => (await db.query<{ kind: string; target: string; seq: number; status: string }>('SELECT kind, target, seq, status FROM outbound WHERE run_id=$1 ORDER BY id', [runId]));

describe('reply matching (D-55..D-60)', () => {
  it('classifies every kind of inbound email correctly', async () => {
    const t0 = Date.now();
    const { runId, invite } = await newRun(t0);
    const at = t0 + 5 * MIN;
    const thread = (g: string) => ({ inReplyTo: invite[g].message_id, references: [invite[g].message_id] });
    const cases: [InboundMsg, string, string | null][] = [
      [msg({ from: 'neha.joshi@example.com', text: 'Yes, coming with my husband. He is vegan.', at, ...thread('G001') }), 'reply', 'G001'],
      [msg({ from: 'ARJUN.MEHTA@example.com', text: "Sorry, can't make it.", at }), 'reply', 'G002'], // address fallback, case-insensitive
      [msg({ from: 'stranger@example.com', text: 'Yes I will come', at, ...thread('G003') }), 'wrong_sender', null],
      [msg({ from: 'priya.k@example.com', text: 'I am out of the office until Monday.', subject: 'Automatic reply: [EV-01]', at, headers: { 'auto-submitted': 'auto-replied' } }), 'auto_reply', 'G003'],
      [msg({ from: 'mailer-daemon@googlemail.com', text: 'Delivery failed', at }), 'bounce', null],
      [msg({ from: 'nobody@else.com', text: 'hello', at }), 'not_on_roster', null],
      [msg({ from: 'rahul.d@example.com', text: 'yes!', at: t0 + 46 * MIN, ...thread('G004') }), 'after_close', 'G004'],
      [msg({ from: 'host@example.com', text: 'copy', at, messageId: invite.G005.message_id }), 'own_email', null],
      [msg({ from: 'sana.shaikh@example.com', text: 'x', at, headers: { 'x-bb-run': runId } }), 'own_email', null],
    ];
    for (const [m, disp, guest] of cases) {
      const r = await ingestMessage(db, m);
      expect([r.disposition, r.guestId], `${m.fromEmail}: ${m.text}`).toEqual([disp, guest]);
    }
    // D-129: unrelated mail leaves no personal details behind
    const [stranger] = await db.query<Record<string, unknown>>(`SELECT from_email, subject, raw_text, clean_text, message_id FROM inbound WHERE disposition='not_on_roster' ORDER BY id DESC LIMIT 1`);
    expect(stranger).toEqual({ from_email: null, subject: null, raw_text: null, clean_text: null, message_id: null });
    const [l] = await db.query<{ reason: string; data: unknown }>(`SELECT reason, data FROM ledger WHERE kind='inbound_not_on_roster' ORDER BY id DESC LIMIT 1`);
    expect(JSON.stringify(l)).not.toContain('nobody@else.com');
    // the same IMAP message twice is stored once
    const again = await ingestMessage(db, cases[0][0]);
    expect(again.disposition).toBe('duplicate');
  });

  it('sandbox runs are never matched to real email', async () => {
    const bytes = new Uint8Array(readFileSync(path.join(import.meta.dirname, '../fixtures/valid.xlsx')));
    await db.query(`UPDATE runs SET state='closed'`); // only the sandbox run is open
    const r = await handleUpload(async () => db, { file: { filename: 'valid.xlsx', bytes }, mode: 'sandbox', sandboxSpeed: 60, baseUrl: 'https://t', now: Date.now() });
    expect(r.status).toBe(201);
    const res = await ingestMessage(db, msg({ from: 'vikram.rao@example.com', text: 'yes', at: Date.now() }));
    expect(res.disposition).not.toBe('reply');
  });
});

describe('the tick', () => {
  beforeEach(async () => {
    await db.query(`UPDATE runs SET state='closed'`); // isolate each test's run
  });

  it('reads replies, updates guests, sends reminders only to those who have not replied', async () => {
    const t0 = Date.now();
    const { runId, invite } = await newRun(t0);
    expect(sender.sent).toHaveLength(6);
    expect(sender.sent.map((m) => m.messageId).sort()).toEqual(Object.values(invite).map((i) => i.message_id).sort()); // D-97
    const inbox = [
      msg({ from: 'neha.joshi@example.com', text: 'Yes! Coming with my husband, he is vegan.', at: t0 + 3 * MIN, inReplyTo: invite.G001.message_id }),
      msg({ from: 'arjun.mehta@example.com', text: "Sorry, can't make it.", at: t0 + 4 * MIN }),
      msg({ from: 'priya.k@example.com', text: 'Out of office', subject: 'Automatic reply', at: t0 + 4 * MIN, headers: { 'auto-submitted': 'auto-replied' } }),
      msg({ from: 'rahul.d@example.com', text: 'We will be there!', at: t0 + 5 * MIN }), // vague company → unclear
    ];
    const r1 = await tick(db, { baseUrl: 'https://t', now: () => t0 + 6 * MIN, inboxEveryMs: 0, inbox: fakeInbox(inbox), sender });
    expect(r1.runs[0].replies_read).toBe(3);
    expect(await statusOf(runId, 'G001')).toMatchObject({ answer: 'attending', plus_ones: 1 });
    expect(await statusOf(runId, 'G002')).toMatchObject({ answer: 'declined' });
    expect(await statusOf(runId, 'G004')).toMatchObject({ answer: 'unclear', clarify_ask: 'party_size' });
    // clarification goes out on that same tick
    expect((await kinds(runId)).filter((k) => k.kind === 'clarify').map((k) => k.target)).toEqual(['G004']);

    // reminder 1 due at T0+15: G003 (auto-reply only), G005, G006 — not G001/G002/G004
    await tick(db, { baseUrl: 'https://t', now: () => t0 + 15 * MIN, inbox: null, sender });
    const rem = (await kinds(runId)).filter((k) => k.kind === 'reminder').map((k) => k.target).sort();
    expect(rem).toEqual(['G003', 'G005', 'G006']);

    // ticking again at the same time sends nothing new (unique key)
    const before = sender.sent.length;
    await tick(db, { baseUrl: 'https://t', now: () => t0 + 15 * MIN, inbox: null, sender });
    expect(sender.sent.length).toBe(before);

    // ledger explains it
    const l = await db.query<{ kind: string; reason: string }>(`SELECT kind, reason FROM ledger WHERE run_id=$1 AND guest_id='G001' ORDER BY id`, [runId]);
    expect(l.map((x) => x.kind)).toEqual(expect.arrayContaining(['email_received', 'reply_parsed', 'status']));
  });

  it('a stored-but-unread reply already stops reminders (D-34)', async () => {
    const t0 = Date.now();
    const { runId } = await newRun(t0);
    await ingestMessage(db, msg({ from: 'sana.shaikh@example.com', text: 'yes', at: t0 + 2 * MIN }));
    // pretend the AI hasn't read it yet: it is stored as a reply but not applied to the guest
    await db.query(`UPDATE inbound SET parse_status='done' WHERE run_id=$1`, [runId]);
    await tick(db, { baseUrl: 'https://t', now: () => t0 + 15 * MIN, inbox: null, sender });
    const rem = (await kinds(runId)).filter((k) => k.kind === 'reminder').map((k) => k.target);
    expect(rem).not.toContain('G005');
  });

  it('opt-out stops every later email', async () => {
    const t0 = Date.now();
    const { runId } = await newRun(t0);
    await tick(db, { baseUrl: 'https://t', now: () => t0 + 2 * MIN, inboxEveryMs: 0, inbox: fakeInbox([msg({ from: 'vikram.rao@example.com', text: 'Please stop emailing me.', at: t0 + MIN })]), sender });
    expect(await statusOf(runId, 'G006')).toMatchObject({ opted_out: true, answer: 'declined' });
    await tick(db, { baseUrl: 'https://t', now: () => t0 + 31 * MIN, inbox: null, sender });
    await tick(db, { baseUrl: 'https://t', now: () => t0 + 40 * MIN, inbox: null, sender });
    expect((await kinds(runId)).filter((k) => k.target === 'G006').map((k) => k.kind)).toEqual(['invite']);
  });

  it('retries a clearly failed send with the same Message-ID, at most 3 tries (D-98)', async () => {
    sender.failNext = 1; // the first invite fails during upload
    const t0 = Date.now();
    const { runId } = await newRun(t0);
    const [f] = await db.query<{ id: string; message_id: string; status: string; attempts: number }>(`SELECT id, message_id, status, attempts FROM outbound WHERE run_id=$1 AND status='failed'`, [runId]);
    expect(f).toMatchObject({ status: 'failed', attempts: 1 });
    await db.query(`UPDATE outbound SET last_attempt_at = now() - interval '2 minutes' WHERE id=$1`, [f.id]);
    sender.failNext = 1;
    const r = await tick(db, { baseUrl: 'https://t', now: () => t0 + MIN, inbox: null, sender });
    expect(r.runs[0].retried).toBe(1);
    await db.query(`UPDATE outbound SET last_attempt_at = now() - interval '2 minutes' WHERE id=$1`, [f.id]);
    await tick(db, { baseUrl: 'https://t', now: () => t0 + 2 * MIN, inbox: null, sender });
    const [after] = await db.query<{ status: string; attempts: number; message_id: string }>(`SELECT status, attempts, message_id FROM outbound WHERE id=$1`, [f.id]);
    expect(after).toMatchObject({ status: 'sent', attempts: 3, message_id: f.message_id });
    expect(sender.sent.filter((m) => m.messageId === f.message_id)).toHaveLength(1);
    // a 4th try never happens
    await db.query(`UPDATE outbound SET status='failed', last_attempt_at = now() - interval '2 minutes' WHERE id=$1`, [f.id]);
    const r2 = await tick(db, { baseUrl: 'https://t', now: () => t0 + 3 * MIN, inbox: null, sender });
    expect(r2.runs[0].retried).toBe(0);
  });

  it('a send stuck in "sending" becomes "unknown" and is never retried', async () => {
    const t0 = Date.now();
    const { runId } = await newRun(t0);
    await db.query(`UPDATE outbound SET status='sending', last_attempt_at = now() - interval '5 minutes' WHERE run_id=$1 AND target='G002'`, [runId]);
    const r = await tick(db, { baseUrl: 'https://t', now: () => t0 + MIN, inbox: null, sender });
    expect(r.swept_unknown).toBe(1);
    const n = sender.sent.length;
    await tick(db, { baseUrl: 'https://t', now: () => t0 + 2 * MIN, inbox: null, sender });
    expect(sender.sent.length).toBe(n);
    expect((await kinds(runId)).find((k) => k.target === 'G002')!.status).toBe('unknown');
  });

  it('two ticks at the same moment never double-send (D-99)', async () => {
    const t0 = Date.now();
    const { runId } = await newRun(t0);
    const n = sender.sent.length;
    await Promise.all([1, 2, 3].map(() => tick(db, { baseUrl: 'https://t', now: () => t0 + 15 * MIN, inbox: null, sender })));
    const reminders = sender.sent.slice(n).filter((m) => m.subject.includes('Reminder'));
    expect(reminders).toHaveLength(6);
    expect(new Set(reminders.map((m) => m.to)).size).toBe(6);
    expect((await kinds(runId)).filter((k) => k.kind === 'reminder')).toHaveLength(6);
  });

  it('nothing goes to guests after close', async () => {
    const t0 = Date.now();
    const { runId } = await newRun(t0);
    const n = sender.sent.length;
    await tick(db, { baseUrl: 'https://t', now: () => t0 + 50 * MIN, inbox: null, sender });
    // only the host hears anything: VIP escalations (G001, G004 never replied), then the report
    expect(sender.sent.slice(n).every((m) => m.to === 'host@example.com')).toBe(true);
    expect((await kinds(runId)).filter((k) => k.kind !== 'invite').map((k) => `${k.kind}:${k.target}`)).toEqual(['escalation:G001', 'escalation:G004', 'report:HOST']);
  });
});

describe('GET /api/tick', () => {
  it('401 without the right key, 200 with it', async () => {
    expect((await TICK(new Request('http://x/api/tick'))).status).toBe(401);
    expect((await TICK(new Request('http://x/api/tick?key=wrong'))).status).toBe(401);
    process.env.EMAIL_PROVIDER = 'log';
    const ok = await TICK(new Request('http://x/api/tick?key=test-secret-123'));
    process.env.EMAIL_PROVIDER = 'gmail';
    expect(ok.status).toBe(200);
    expect((await ok.json()).ok).toBe(true);
  });
});
