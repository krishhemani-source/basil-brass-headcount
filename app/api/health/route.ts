// GET /api/health — database, email sending + inbox login, cron secret, Gemini key.
import { getDb } from '@/lib/db/pool';
import { getSender, providerName } from '@/lib/email/sender';
import { json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const withTimeout = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

export async function GET() {
  const checks: Record<string, { ok: boolean; detail: string }> = {};
  try {
    const db = await getDb();
    const [{ runs }] = await db.query<{ runs: number }>('SELECT count(*)::int AS runs FROM runs');
    checks.database = { ok: true, detail: `connected; ${runs} run(s) stored` };
  } catch (e) {
    checks.database = { ok: false, detail: (e as Error).message.slice(0, 200) };
  }
  const p = providerName();
  if (p === 'log') {
    checks.email_sending = { ok: false, detail: 'EMAIL_PROVIDER=log: emails are NOT really sent (development only)' };
    checks.email_inbox = { ok: false, detail: 'inbox not read in log mode' };
  } else {
    const tmo = { ok: false, detail: 'timed out after 12 s' };
    const [send, inbox] = await Promise.all([
      withTimeout(getSender('real').then((s) => s.verify()).catch((e) => ({ ok: false, detail: (e as Error).message })), 12_000, tmo),
      withTimeout(import('@/lib/email/imap').then((m) => m.verifyImap()), 12_000, tmo),
    ]);
    checks.email_sending = { ok: send.ok, detail: `${p}: ${send.detail}` };
    checks.email_inbox = inbox;
  }
  checks.cron_secret = { ok: !!process.env.CRON_SECRET, detail: process.env.CRON_SECRET ? 'set' : 'missing' };
  checks.gemini_key = { ok: !!process.env.GEMINI_API_KEY, detail: process.env.GEMINI_API_KEY ? `set (model: ${process.env.GEMINI_MODEL || 'not set'})` : 'missing (added in M4)' };
  const ok = Object.values(checks).every((c) => c.ok);
  return json(ok ? 200 : 503, { ok, checks, time: new Date().toISOString() });
}
