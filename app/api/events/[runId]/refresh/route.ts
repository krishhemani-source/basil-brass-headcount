// POST /api/events/:runId/refresh — lets an open dashboard move the clock forward without
// knowing CRON_SECRET (D-106). Real runs: the full tick, at most once every 15 s across all
// visitors. Practice runs: only that run (no Gmail), at most once every 3 s.
import { getDb } from '@/lib/db/pool';
import { getRun } from '@/lib/db/repo';
import { claimThrottle, tick } from '@/lib/engine/tick';
import { baseUrl, json, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: Request, ctx: { params: Promise<{ runId: string }> }) {
  return safe(async () => {
    const { runId } = await ctx.params;
    const db = await getDb();
    const run = await getRun(db, runId);
    if (!run) return json(404, { ok: false, errors: [{ code: 'RUN_NOT_FOUND', sheet: null, row: null, message: 'No run with that id.' }] });
    if (run.state === 'closed') return json(200, { ok: true, refreshed: false, reason: 'run is closed' });
    if (run.mode === 'sandbox') {
      if (!(await claimThrottle(db, `refresh:${runId}`, 3_000))) return json(200, { ok: true, refreshed: false, reason: 'refreshed less than 3 s ago' });
      const r = await tick(db, { baseUrl: baseUrl(req), budgetMs: 40_000, onlyRun: runId, inbox: null });
      return json(200, { ok: true, refreshed: true, tick: r });
    }
    if (!(await claimThrottle(db, 'refresh', 15_000))) return json(200, { ok: true, refreshed: false, reason: 'refreshed less than 15 s ago' });
    const r = await tick(db, { baseUrl: baseUrl(req), budgetMs: 40_000 });
    return json(200, { ok: true, refreshed: true, tick: r });
  });
}
