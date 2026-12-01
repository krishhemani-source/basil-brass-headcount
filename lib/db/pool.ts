// One tiny DB interface, two backends:
//  - Neon (production): DATABASE_URL=postgres://...  via @neondatabase/serverless Pool
//  - PGlite (local tests/dev only): DATABASE_URL=pglite:memory  or  pglite:./.pglite
import { SCHEMA_SQL } from './schema';

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs fn inside BEGIN/COMMIT; rolls back on error. */
  tx<T>(fn: (q: Db) => Promise<T>): Promise<T>;
  /** Runs a multi-statement script with no parameters (migrations). */
  exec(sql: string): Promise<void>;
}

let dbPromise: Promise<Db> | null = null;

export function getDb(): Promise<Db> {
  if (!dbPromise) dbPromise = makeDb(process.env.DATABASE_URL ?? '');
  return dbPromise;
}

/** For tests: replace the singleton. */
export function setDb(db: Db | null) {
  dbPromise = db ? Promise.resolve(db) : null;
}

export async function makeDb(url: string): Promise<Db> {
  if (!url) throw new DbConfigError('DATABASE_URL is not set. Copy .env.example to .env.local and fill it in.');
  if (url.startsWith('pglite:')) {
    // Local-only database: create tables automatically on first use.
    const db = await makePglite(url.slice('pglite:'.length));
    await migrate(db);
    return db;
  }
  return makeNeon(url);
}

export class DbConfigError extends Error {}

async function makeNeon(url: string): Promise<Db> {
  const { Pool, neonConfig } = await import('@neondatabase/serverless');
  if (typeof WebSocket === 'undefined') {
    // Node < 22 has no global WebSocket; Node 22+ and Vercel do.
    throw new DbConfigError('This Node version has no WebSocket; use Node 22 or newer.');
  }
  neonConfig.webSocketConstructor = WebSocket;
  const pool = new Pool({ connectionString: url, max: 5 });
  const wrap = (client: { query: (s: string, p?: unknown[]) => Promise<{ rows: unknown[] }> }): Db => ({
    async query<T>(sql: string, params?: unknown[]) {
      return (await client.query(sql, params)).rows as T[];
    },
    tx: () => {
      throw new Error('nested transactions are not supported');
    },
    exec: async (sql: string) => {
      await client.query(sql);
    },
  });
  return {
    async exec(sql: string) {
      await pool.query(sql);
    },
    async query<T>(sql: string, params?: unknown[]) {
      return (await pool.query(sql, params)).rows as T[];
    },
    async tx<T>(fn: (q: Db) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(wrap(client));
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
  };
}

async function makePglite(where: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = where === 'memory' || where === '' ? new PGlite() : new PGlite(where);
  await pg.waitReady;
  let chain: Promise<unknown> = Promise.resolve(); // PGlite is single-connection: serialise transactions
  const db: Db = {
    async exec(sql: string) {
      await pg.exec(sql);
    },
    async query<T>(sql: string, params?: unknown[]) {
      return (await pg.query(sql, params as unknown[])).rows as T[];
    },
    tx<T>(fn: (q: Db) => Promise<T>) {
      const run = chain.then(() =>
        pg.transaction(async (t) =>
          fn({
            async query<U>(sql: string, params?: unknown[]) {
              return (await t.query(sql, params as unknown[])).rows as U[];
            },
            tx: () => {
              throw new Error('nested transactions are not supported');
            },
            exec: async (sql: string) => {
              await t.exec(sql);
            },
          }),
        ),
      );
      chain = run.catch(() => {});
      return run as Promise<T>;
    },
  };
  return db;
}

export async function migrate(db: Db) {
  await db.exec(SCHEMA_SQL);
}
