// Prints the latest run's ledger (debugging a live test). Run: npx tsx --env-file=.env.local scripts/last-ledger.ts
import { getDb } from '../lib/db/pool';
(async () => {
  const db = await getDb();
  const [r] = await db.query<{ id: string; mode: string }>('SELECT id, mode FROM runs ORDER BY created_at DESC LIMIT 1');
  console.log('mode', r.mode);
  for (const l of await db.query<{ guest_id: string; kind: string; reason: string }>('SELECT guest_id, kind, reason FROM ledger WHERE run_id=$1 ORDER BY id', [r.id])) console.log(l.guest_id ?? '-', l.kind, '|', l.reason.slice(0, 220));
  for (const i of await db.query<{ guest_id: string; clean_text: string }>("SELECT guest_id, clean_text FROM inbound WHERE run_id=$1 AND disposition='reply' ORDER BY id", [r.id])) console.log('REPLY', i.guest_id, JSON.stringify(i.clean_text));
  process.exit(0);
})();
