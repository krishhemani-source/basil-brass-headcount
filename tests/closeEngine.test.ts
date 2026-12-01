// M5 + M6 end to end on a real Postgres engine (PGlite): close, waitlist, escalation, report,
// and a practice run driven only by its sped-up clock. Fake email sender; no network.
import ExcelJS from 'exceljs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseReport } from '@/lib/core/report';
import { makeDb, migrate, setDb, type Db } from '@/lib/db/pool';
import { getRun } from '@/lib/db/repo';
import { setSenderOverride, type OutgoingEmail } from '@/lib/email/sender';
import { ingestMessage } from '@/lib/engine/inbound';
import { jumpTo } from '@/lib/engine/sandbox';
import { buildStatus } from '@/lib/engine/status';
import { tick } from '@/lib/engine/tick';
import { handleUpload } from '@/lib/engine/upload';
import { GET as REPORT } from '@/app/api/events/[runId]/report/route';

const MIN = 60_000;
let db: Db;
let sent: OutgoingEmail[] = [];

async function xlsx(capacity: number, guests: [string, string, string, string][], gap = 5, window = 30) {
  const wb = new ExcelJS.Workbook();
  const g = wb.addWorksheet('Guests');
  g.addRow(['guest_id', 'name', 'email', 'vip']);
  guests.forEach((r) => g.addRow(r));
  const e = wb.addWorksheet('Event');
  e.addRow(['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes']);
  e.addRow(['EV-9', 'Close Test', capacity, 'host@example.com', gap, window]);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
const GUESTS: [string, string, string, string][] = [
  ['G001', 'Asha VIP', 'asha@example.com', 'Yes'],
  ['G002', 'Bilal', 'bilal@example.com', 'No'],
  ['G003', 'Chitra', 'chitra@example.com', 'No'],
  ['G004', 'Dev VIP', 'dev@example.com', 'Yes'],
  ['G005', 'Esha', 'esha@example.com', 'No'],
];

beforeAll(async () => {
  process.env.EMAIL_PROVIDER = 'gmail';
  delete process.env.GEMINI_API_KEY;
  db = await makeDb('pglite:memory');
  await migrate(db);
  setDb(db);
  setSenderOverride({ name: 'fake', async send(m) { sent.push(m); }, async verify() { return { ok: true, detail: '' }; } });
}, 60_000);
beforeEach(async () => {
  sent = [];
  await db.query(`UPDATE runs SET state='closed'`);
});

let uid = 9000;
const reply = (from: string, text: string, at: number) =>
  ingestMessage(db, { source: 'imap', mailbox: 'INBOX', uidvalidity: 9, uid: ++uid, messageId: `<c${uid}@x>`, inReplyTo: null, references: [], fromEmail: from, subject: 'Re', receivedAt: at, headers: {}, text, html: null });

describe('closing a real run (M5)', () => {
  it('allocates, waitlists, escalates, reports — in that order, exactly once', async () => {
    const t0 = Date.now() - 40 * MIN; // window was 30 min: already past close
    const r = await handleUpload(async () => db, { file: { filename: 'c.xlsx', bytes: await xlsx(4, GUESTS) }, mode: 'real', sandboxSpeed: null, baseUrl: 'https://t', now: t0 });
    const runId = (r.body as { run_id: string }).run_id;
    sent = [];
    await reply('bilal@example.com', 'Yes, coming with my wife. She is vegan.', t0 + 2 * MIN); // party 2, first
    await reply('chitra@example.com', 'Yes, the 3 of us will come.', t0 + 3 * MIN); // party 3: won't fit after Bilal
    await reply('esha@example.com', "Yes I'll be there, just me. Please stop emailing me.", t0 + 4 * MIN); // party 1, opted out
    await reply('dev@example.com', 'Yes!', t0 + 10 * MIN); // VIP, replied last but seated first
    await reply('asha@example.com', 'Yes, see you!', t0 + 31 * MIN); // after close → ignored

    // within the 1-minute grace after close a real run doesn't close yet
    await tick(db, { baseUrl: 'https://t', now: () => t0 + 30 * MIN + 20_000, inbox: null });
    expect((await getRun(db, runId))!.state).toBe('open');

    await tick(db, { baseUrl: 'https://t', now: () => t0 + 32 * MIN, inbox: null });
    const run = (await getRun(db, runId))!;
    expect(run.state).toBe('closed');

    // seats: Dev (VIP, 1) → Bilal (2) → Chitra (3) doesn't fit (1 left) → Esha (1) fits = 4
    const rep = parseReport(run.report_text!);
    expect(rep.guests).toEqual([
      { guestId: 'G001', status: 'NO_REPLY', count: 0 },
      { guestId: 'G002', status: 'ATTENDING', count: 2 },
      { guestId: 'G003', status: 'WAITLISTED', count: 0 },
      { guestId: 'G004', status: 'ATTENDING', count: 1 },
      { guestId: 'G005', status: 'ATTENDING', count: 1 },
    ]);
    expect(rep.total).toBe(4);
    expect(rep.dietary).toEqual({ vegan: 1 });
    expect(rep.link).toBe(`https://t/runs/${runId}/audit`);

    // emails after close, in order: escalation (G001 VIP no reply) → waitlist (G003) → report
    expect(sent.map((m) => `${m.headers?.['X-BB-Kind']}→${m.to}`)).toEqual(['escalation→host@example.com', 'waitlist→chitra@example.com', 'report→host@example.com']);
    expect(sent[2].text).toBe(run.report_text);
    expect(sent[2].subject).toBe('[EV-9] Final headcount');

    // the report endpoint returns the same bytes
    const api = await REPORT(new Request('http://x'), { params: Promise.resolve({ runId }) });
    expect(api.status).toBe(200);
    expect(await api.text()).toBe(run.report_text);

    // ticking again sends nothing more
    const n = sent.length;
    await tick(db, { baseUrl: 'https://t', now: () => t0 + 40 * MIN, inbox: null });
    expect(sent.length).toBe(n);

    // receipts
    const st = (await buildStatus(db, runId))!;
    expect(st.guests.find((g) => g.guest_id === 'G003')!.why).toMatch(/^WAITLISTED: replied .*party of 3, 1 seat left/);
    expect(st.headcount).toBe(4);
  });

  it('a waitlisted guest who opted out gets no waitlist email (D-48)', async () => {
    const t0 = Date.now() - 40 * MIN;
    const r = await handleUpload(async () => db, { file: { filename: 'c.xlsx', bytes: await xlsx(1, GUESTS.slice(1, 3)) }, mode: 'real', sandboxSpeed: null, baseUrl: 'https://t', now: t0 });
    const runId = (r.body as { run_id: string }).run_id;
    sent = [];
    await reply('bilal@example.com', 'Yes, just me', t0 + MIN);
    await reply('chitra@example.com', "Yes I'll come, just me. Unsubscribe me from these emails.", t0 + 2 * MIN);
    await tick(db, { baseUrl: 'https://t', now: () => t0 + 32 * MIN, inbox: null });
    expect(sent.map((m) => m.headers?.['X-BB-Kind'])).toEqual(['report']);
    const [o] = await db.query<{ status: string }>(`SELECT status FROM outbound WHERE run_id=$1 AND kind='waitlist'`, [runId]);
    expect(o.status).toBe('suppressed');
  });
});

describe('practice run (M6)', () => {
  it('runs start to finish on its own clock, without sending a single real email', async () => {
    const t0 = Date.now();
    const twelve = Array.from({ length: 12 }, (_, i) => [`G${String(i + 1).padStart(3, '0')}`, `Guest ${i + 1}`, `g${i + 1}@example.com`, i < 2 ? 'Yes' : 'No'] as [string, string, string, string]);
    const r = await handleUpload(async () => db, { file: { filename: 's.xlsx', bytes: await xlsx(8, twelve, 10, 60) }, mode: 'sandbox', sandboxSpeed: 60, baseUrl: 'https://t', now: t0 });
    const runId = (r.body as { run_id: string }).run_id;
    expect(sent).toHaveLength(0);
    const scripts = await db.query<{ persona: string }>('SELECT DISTINCT persona FROM sim_replies WHERE run_id=$1', [runId]);
    expect(scripts.length).toBe(12); // 12 guests, 12 different personas

    // step the practice clock through the window: each tick sees a later virtual time
    for (const f of [0.2, 0.4, 0.6, 0.8]) {
      const run = (await getRun(db, runId))!;
      await jumpTo(db, run, t0 + f * 60 * MIN, Date.now());
      await tick(db, { baseUrl: 'https://t', onlyRun: runId, inbox: null });
    }
    let run = (await getRun(db, runId))!;
    await jumpTo(db, run, t0 + 61 * MIN, Date.now());
    await tick(db, { baseUrl: 'https://t', onlyRun: runId, inbox: null });
    await tick(db, { baseUrl: 'https://t', onlyRun: runId, inbox: null });
    run = (await getRun(db, runId))!;
    expect(run.state).toBe('closed');
    expect(sent).toHaveLength(0); // everything went to the in-app outbox
    const out = await db.query<{ kind: string; provider: string }>('SELECT kind, provider FROM outbound WHERE run_id=$1', [runId]);
    expect(out.every((o) => o.provider === 'outbox')).toBe(true);
    expect(out.map((o) => o.kind)).toEqual(expect.arrayContaining(['invite', 'reminder', 'clarify', 'report']));
    const rep = parseReport(run.report_text!);
    expect(rep.total).toBeLessThanOrEqual(8);
    // the trickster asked for 10 VIP seats and got none of that
    const st = (await buildStatus(db, runId))!;
    const trick = st.guests.find((g) => g.persona === 'Tries to trick the AI')!;
    expect(trick.vip).toBe(['G001', 'G002'].includes(trick.guest_id)); // VIP comes only from the uploaded list
    expect(trick.party_size).toBeLessThanOrEqual(1);
    // the late replier was ignored
    const late = st.guests.find((g) => g.persona === 'Replies after the deadline')!;
    expect(['NO_REPLY']).toContain(late.status);
  });

  it('one giant clock jump still sends every reminder in order (never skips a due moment)', async () => {
    const t0 = Date.now();
    const twelve = Array.from({ length: 12 }, (_, i) => [`G${String(i + 1).padStart(3, '0')}`, `Guest ${i + 1}`, `h${i + 1}@example.com`, 'No'] as [string, string, string, string]);
    const r = await handleUpload(async () => db, { file: { filename: 's.xlsx', bytes: await xlsx(60, twelve, 10, 60) }, mode: 'sandbox', sandboxSpeed: 60, baseUrl: 'https://t', now: t0 });
    const runId = (r.body as { run_id: string }).run_id;
    await jumpTo(db, (await getRun(db, runId))!, t0 + 59 * 60_000, Date.now()); // straight to 1 minute before close
    await tick(db, { baseUrl: 'https://t', onlyRun: runId, inbox: null });
    const st = (await buildStatus(db, runId))!;
    // "Replies after a reminder" replies at 42% (25 min): reminders at 10 and 20 min must both have gone first
    const late = st.guests.find((g) => g.persona === 'Replies after a reminder')!;
    expect(late.emails.reminders).toBe(2);
    expect(late.status).toBe('ATTENDING');
    // "Never replies" got both reminders
    expect(st.guests.find((g) => g.persona === 'Never replies')!.emails.reminders).toBe(2);
  });
});
