// Shows the most recent run's emails and ledger (for debugging a live test).
// Run: npx tsx --env-file=.env.local scripts/last-run.ts
import { getDb } from '../lib/db/pool';
(async () => {
  const db = await getDb();
  const [r] = await db.query<{ id: string; event_id: string; state: string; created_at: Date; close_at: Date }>('SELECT id, event_id, state, created_at, close_at FROM runs ORDER BY created_at DESC LIMIT 1');
  if (!r) return console.log('no runs');
  console.log('run', r.id, r.event_id, r.state, 'created', new Date(r.created_at).toISOString(), 'closes', new Date(r.close_at).toISOString());
  for (const o of await db.query<Record<string, unknown>>('SELECT target, kind, seq, status, provider, attempts, last_error, sent_at FROM outbound WHERE run_id=$1 ORDER BY id', [r.id])) console.log(' ', o);
  const rej = await db.query<Record<string, unknown>>('SELECT event_id, filename, email_status, created_at, errors FROM rejections ORDER BY id DESC LIMIT 1');
  console.log('last rejection:', JSON.stringify(rej[0] ?? null).slice(0, 400));
  process.exit(0);
})();
