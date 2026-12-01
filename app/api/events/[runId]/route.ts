// GET /api/events/:runId — full status JSON, per-guest status, ledger summary.
import { getDb } from '@/lib/db/pool';
import { buildStatus } from '@/lib/engine/status';
import { json, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ runId: string }> }) {
  return safe(async () => {
    const { runId } = await ctx.params;
    const status = await buildStatus(await getDb(), runId);
    if (!status) return json(404, { ok: false, errors: [{ code: 'RUN_NOT_FOUND', sheet: null, row: null, message: `No run with id "${runId}".` }] });
    return json(200, status);
  });
}
