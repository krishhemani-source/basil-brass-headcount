// GET /api/tick?key=CRON_SECRET — called every minute by cron-job.org (D-105).
// Wrong or missing key → 401. Safe to call twice at once (D-99).
import { timingSafeEqual } from 'node:crypto';
import { getDb } from '@/lib/db/pool';
import { tick } from '@/lib/engine/tick';
import { baseUrl, json, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function keyOk(req: Request): boolean {
  const secret = process.env.CRON_SECRET ?? '';
  if (!secret) return false;
  const url = new URL(req.url);
  const given = url.searchParams.get('key') ?? (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(req: Request) {
  return safe(async () => {
    if (!process.env.CRON_SECRET) return json(503, { ok: false, errors: [{ code: 'CRON_NOT_CONFIGURED', sheet: null, row: null, message: 'CRON_SECRET is not set on the server.' }] });
    if (!keyOk(req)) return json(401, { ok: false, errors: [{ code: 'UNAUTHORIZED', sheet: null, row: null, message: 'Missing or wrong ?key=' }] });
    const db = await getDb();
    return json(200, await tick(db, { baseUrl: baseUrl(req) }));
  });
}
