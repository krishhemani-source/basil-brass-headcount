// POST /api/events/:runId/clock — practice runs only: {speed: 1..600} or {jump: "close"}.
// Real runs never accept this (their clock is the real clock).
import { getDb } from '@/lib/db/pool';
import { getRun } from '@/lib/db/repo';
import { jumpTo, setSpeed } from '@/lib/engine/sandbox';
import { json, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, ctx: { params: Promise<{ runId: string }> }) {
  return safe(async () => {
    const { runId } = await ctx.params;
    const db = await getDb();
    const run = await getRun(db, runId);
    if (!run) return json(404, { ok: false, errors: [{ code: 'RUN_NOT_FOUND', sheet: null, row: null, message: 'No run with that id.' }] });
    if (run.mode !== 'sandbox') return json(409, { ok: false, errors: [{ code: 'NOT_SANDBOX', sheet: null, row: null, message: 'Only practice runs have an adjustable clock.' }] });
    const body = (await req.json().catch(() => ({}))) as { speed?: number; jump?: string };
    if (body.jump === 'close') {
      await jumpTo(db, run, new Date(run.close_at).getTime() + 1000, Date.now());
      return json(200, { ok: true, jumped: 'close' });
    }
    const speed = Number(body.speed);
    if (!Number.isFinite(speed) || speed <= 0) return json(400, { ok: false, errors: [{ code: 'BAD_SPEED', sheet: null, row: null, message: 'speed must be a number from 1 to 600' }] });
    return json(200, { ok: true, speed: await setSpeed(db, run, speed, Date.now()) });
  });
}
