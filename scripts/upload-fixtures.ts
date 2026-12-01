// Uploads every fixture to a running app and checks each response against fixtures/manifest.json.
// Run:  npm run fixtures:check                        (local, http://localhost:3107)
//       npm run fixtures:check -- https://your-app.vercel.app
// WARNING: against a server with real email turned on, the valid files send invites
// to @example.com addresses (they will bounce harmlessly).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import manifest from '../fixtures/manifest.json';

const base = (process.argv[2] || 'http://localhost:3107').replace(/\/$/, '');

async function main() {
  let pass = 0;
  for (const f of manifest) {
    const fd = new FormData();
    fd.append('file', new Blob([readFileSync(path.join('fixtures', f.file))]), f.file);
    const r = await fetch(`${base}/api/events`, { method: 'POST', body: fd });
    const j = (await r.json().catch(() => ({}))) as { ok?: boolean; errors?: { code: string; row: number | null }[]; run_id?: string };
    const expectStatus = f.errors.length ? 400 : 201;
    const got = (j.errors ?? []).map((e) => e.code).sort().join(',');
    const ok = r.status === expectStatus && got === [...f.errors].sort().join(',');
    if (ok) pass++;
    const detail = j.ok ? `run ${j.run_id}` : (j.errors ?? []).map((e) => e.code + (e.row ? `@row${e.row}` : '')).join(', ');
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${String(r.status).padEnd(4)} ${f.file.padEnd(28)} ${detail}`);
  }
  console.log(`\n${pass}/${manifest.length} fixtures behaved as expected against ${base}`);
  process.exit(pass === manifest.length ? 0 : 1);
}
main().catch((e) => {
  console.error(`Could not reach ${base}: ${e.message}. Is the app running?`);
  process.exit(1);
});
