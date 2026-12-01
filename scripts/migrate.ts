// Creates/updates all tables. Run:  npm run migrate   (reads DATABASE_URL from .env.local)
import { makeDb, migrate } from '../lib/db/pool';

async function main() {
  const url = process.env.DATABASE_URL ?? '';
  if (!url) {
    console.error('DATABASE_URL is missing. Put it in .env.local (see .env.example).');
    process.exit(1);
  }
  const db = await makeDb(url);
  await migrate(db);
  const tables = await db.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
  );
  const where = url.startsWith('pglite:') ? 'local PGlite' : new URL(url).host;
  console.log(`Migration OK on ${where}. Tables: ${tables.map((t) => t.table_name).join(', ')}`);
  process.exit(0);
}
main().catch((e) => {
  console.error('Migration failed:', e.message);
  process.exit(1);
});
