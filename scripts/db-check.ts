// Quick look inside the database: row counts + proof the safety rules are active.
// Run:  npx tsx --env-file-if-exists=.env.local scripts/db-check.ts
import { makeDb } from '../lib/db/pool';

async function main() {
  const db = await makeDb(process.env.DATABASE_URL ?? '');
  const [c] = await db.query<Record<string, number>>(`SELECT
    (SELECT count(*) FROM runs)::int AS runs, (SELECT count(*) FROM guests)::int AS guests,
    (SELECT count(*) FROM outbound)::int AS emails, (SELECT count(*) FROM rejections)::int AS rejections,
    (SELECT count(*) FROM ledger)::int AS ledger_rows`);
  console.log('Row counts:', c);
  try { await db.query("UPDATE ledger SET reason='tampered' WHERE id = (SELECT min(id) FROM ledger)"); console.log('Ledger edit: ALLOWED (bad!)'); }
  catch (e) { console.log('Ledger edit blocked:', (e as Error).message); }
  const [o] = await db.query<Record<string, unknown>>('SELECT run_id, target, kind, seq FROM outbound LIMIT 1');
  try { await db.query(`INSERT INTO outbound (run_id,target,kind,seq,to_email,subject,body,message_id,status) VALUES ($1,$2,$3,$4,'x','x','x','<dup-test>','queued')`, [o.run_id, o.target, o.kind, o.seq]); console.log('Duplicate email: ALLOWED (bad!)'); }
  catch (e) { console.log('Duplicate email blocked:', (e as Error).message); }
  const t = await db.query<{ at: Date }>('SELECT t0 AS at FROM runs ORDER BY created_at DESC LIMIT 1');
  console.log('Latest run T0 stored as UTC:', new Date(t[0].at).toISOString());
  process.exit(0);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
