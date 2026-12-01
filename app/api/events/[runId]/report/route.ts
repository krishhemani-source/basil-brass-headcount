// GET /api/events/:runId/report — the final report as text/plain (409 until closed).
// The body is byte-for-byte the same as the "[EVENT_ID] Final headcount" email (D-89).
import { getDb } from '@/lib/db/pool';
import { getRun } from '@/lib/db/repo';
import { json, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ runId: string }> }) {
  return safe(async () => {
    const { runId } = await ctx.params;
    const run = await getRun(await getDb(), runId);
    if (!run) return json(404, { ok: false, errors: [{ code: 'RUN_NOT_FOUND', sheet: null, row: null, message: `No run with id "${runId}".` }] });
    if (run.state !== 'closed' || !run.report_text) {
      return json(409, {
        ok: false,
        state: run.state,
        window_closes_at: new Date(run.close_at).toISOString(),
        errors: [{ code: 'NOT_CLOSED', sheet: null, row: null, message: 'The RSVP window has not closed yet, so there is no final report.' }],
      });
    }
    return new Response(run.report_text, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  });
}
