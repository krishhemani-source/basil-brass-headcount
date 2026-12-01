// Integration: real route handlers + real Postgres engine (PGlite, in memory).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeDb, migrate, setDb, type Db } from '@/lib/db/pool';
import { POST } from '@/app/api/events/route';
import { GET as STATUS } from '@/app/api/events/[runId]/route';
import { GET as REPORT } from '@/app/api/events/[runId]/report/route';
import manifest from '@/fixtures/manifest.json';

const DIR = path.resolve(__dirname, '../fixtures');
let db: Db;

beforeAll(async () => {
  process.env.EMAIL_PROVIDER = 'log';
  process.env.APP_BASE_URL = 'https://test.local';
  db = await makeDb('pglite:memory');
  await migrate(db);
  setDb(db);
}, 60_000);

function upload(file: string | null, opts: { field?: string; query?: string; raw?: BodyInit; contentType?: string } = {}) {
  let body: BodyInit;
  const headers: Record<string, string> = {};
  if (opts.raw !== undefined) {
    body = opts.raw;
    if (opts.contentType) headers['content-type'] = opts.contentType;
  } else {
    const fd = new FormData();
    if (file) fd.append(opts.field ?? 'file', new Blob([readFileSync(path.join(DIR, file))]), file);
    body = fd;
  }
  return POST(new Request(`http://localhost/api/events${opts.query ?? ''}`, { method: 'POST', body, headers }));
}
const params = (runId: string) => ({ params: Promise.resolve({ runId }) });

describe('POST /api/events with every fixture', () => {
  for (const f of manifest) {
    it(`${f.file} → ${f.errors.length ? 400 : 201}`, async () => {
      const r = await upload(f.file);
      const j = await r.json();
      expect(r.status).toBe(f.errors.length ? 400 : 201);
      expect(j.ok).toBe(f.errors.length === 0);
      if (f.errors.length) {
        expect(j.errors.map((e: { code: string }) => e.code).sort()).toEqual([...f.errors].sort());
        for (const e of j.errors) expect(Object.keys(e).sort()).toEqual(['code', 'message', 'row', 'sheet']);
      }
    });
  }
});

describe('upload edge cases', () => {
  it('no file at all → 400 FILE_MISSING', async () => {
    const r = await upload(null);
    expect(r.status).toBe(400);
    expect((await r.json()).errors[0].code).toBe('FILE_MISSING');
  });
  it('not multipart (JSON body) → 400 FILE_MISSING, never 500', async () => {
    const r = await upload(null, { raw: '{"hello":1}', contentType: 'application/json' });
    expect(r.status).toBe(400);
  });
  it('broken multipart → 400, never 500', async () => {
    const r = await upload(null, { raw: '--xx\r\ngarbage', contentType: 'multipart/form-data; boundary=xx' });
    expect(r.status).toBe(400);
  });
  it('file in a field not called "file" is still found', async () => {
    const r = await upload('valid.xlsx', { field: 'guestlist' });
    expect(r.status).toBe(201);
  });
  it('rejection with valid host is recorded and (log) emailed; [NO-EVENT-ID] when event_id missing', async () => {
    const r = await (await upload('err-event-id-missing.xlsx')).json();
    expect(r.rejection_email).toMatch(/^sent to host@example.com via log/);
    const [row] = await db.query<{ event_id: string | null; email_status: string }>('SELECT event_id, email_status FROM rejections ORDER BY id DESC LIMIT 1');
    expect(row.event_id).toBeNull();
    const [l] = await db.query<{ reason: string }>("SELECT reason FROM ledger WHERE kind='upload_rejected' ORDER BY id DESC LIMIT 1");
    expect(l.reason).toMatch(/^\[NO-EVENT-ID\]/);
  });
  it('rejection with invalid host → no email', async () => {
    const r = await (await upload('err-host-email-invalid.xlsx')).json();
    expect(r.rejection_email).toMatch(/^not_sent: no valid host email/);
  });
});

describe('a valid upload', () => {
  it('creates a run, sends invites (log), status works, report is 409, re-upload makes a new run', async () => {
    const r = await upload('valid.xlsx');
    const j = await r.json();
    expect(r.status).toBe(201);
    expect(Object.keys(j)).toEqual(expect.arrayContaining(['ok', 'run_id', 'event_id', 'guests', 'invites_scheduled_at', 'window_closes_at']));
    expect(j).toMatchObject({ ok: true, event_id: 'EV-01', guests: 6, mode: 'real', invites: { sent: 6, pending: 0, failed: 0, provider: 'log' } });
    expect(new Date(j.window_closes_at).getTime() - new Date(j.invites_scheduled_at).getTime()).toBe(45 * 60_000);

    const out = await db.query<{ kind: string; subject: string; message_id: string; status: string }>('SELECT kind, subject, message_id, status FROM outbound WHERE run_id=$1', [j.run_id]);
    expect(out).toHaveLength(6);
    expect(out.every((o) => o.kind === 'invite' && o.status === 'sent' && o.subject.startsWith('[EV-01] '))).toBe(true);
    expect(new Set(out.map((o) => o.message_id)).size).toBe(6);

    const st = await (await STATUS(new Request('http://x'), params(j.run_id))).json();
    expect(st).toMatchObject({ ok: true, state: 'open', capacity: 60 });
    expect(st.guests.map((g: { status: string }) => g.status)).toEqual(Array(6).fill('INVITED'));
    expect(st.ledger_summary.by_kind).toMatchObject({ run_created: 1, email_sent: 6 });

    const rep = await REPORT(new Request('http://x'), params(j.run_id));
    expect(rep.status).toBe(409);

    const again = await (await upload('valid.xlsx')).json();
    expect(again.run_id).not.toBe(j.run_id);
  });
  it('sandbox mode is opt-in only and uses the outbox', async () => {
    const real = await (await upload('valid.xlsx')).json();
    expect(real.mode).toBe('real');
    const sb = await (await upload('valid.xlsx', { query: '?mode=sandbox&speed=60' })).json();
    expect(sb).toMatchObject({ mode: 'sandbox', invites: { provider: 'outbox' } });
  });
  it('unknown run → 404 for status and report', async () => {
    expect((await STATUS(new Request('http://x'), params('nope'))).status).toBe(404);
    expect((await REPORT(new Request('http://x'), params('00000000-0000-0000-0000-000000000000'))).status).toBe(404);
  });
});

describe('database guarantees', () => {
  it('duplicate send key is impossible (D-95)', async () => {
    const [o] = await db.query<Record<string, unknown>>('SELECT * FROM outbound LIMIT 1');
    await expect(
      db.query(`INSERT INTO outbound (run_id, target, kind, seq, to_email, subject, body, message_id, status) VALUES ($1,$2,$3,$4,'x','x','x','<other>','queued')`, [o.run_id, o.target, o.kind, o.seq]),
    ).rejects.toThrow(/outbound_send_key/);
  });
  it('ledger is append-only (D-04)', async () => {
    await expect(db.query('UPDATE ledger SET reason = $1', ['tampered'])).rejects.toThrow(/append-only/);
    await expect(db.query('DELETE FROM ledger')).rejects.toThrow(/append-only/);
  });
});
