// POST /api/events — upload a guest list (multipart; file in any field, "file" preferred).
//   ?mode=sandbox   opt-in sandbox run (default is ALWAYS real)
//   201 {ok:true, run_id, event_id, guests, invites_scheduled_at, window_closes_at, ...}
//   400 {ok:false, errors:[{code, sheet, row, message}], warnings:[...]}
import { getDb } from '@/lib/db/pool';
import { handleUpload } from '@/lib/engine/upload';
import { baseUrl, json, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type FileLike = { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };
const isFile = (v: unknown): v is FileLike => !!v && typeof v === 'object' && typeof (v as FileLike).arrayBuffer === 'function' && 'name' in (v as object);

export async function POST(req: Request) {
  return safe(async () => {
    const url = new URL(req.url);
    const mode = url.searchParams.get('mode') === 'sandbox' ? 'sandbox' : 'real';
    const speed = Number(url.searchParams.get('speed'));

    let file: { filename: string; bytes: Uint8Array } | null = null;
    const ct = req.headers.get('content-type') ?? '';
    if (ct.toLowerCase().includes('multipart/form-data')) {
      try {
        const form = await req.formData();
        const preferred = form.get('file');
        let picked: FileLike | undefined = isFile(preferred) ? preferred : undefined;
        if (!picked) for (const v of form.values()) if (isFile(v)) { picked = v; break; }
        // A browser form with no file chosen sends an empty, nameless file part.
        if (picked && !(picked.size === 0 && !picked.name)) {
          file = { filename: picked.name || 'upload.xlsx', bytes: new Uint8Array(await picked.arrayBuffer()) };
        }
      } catch {
        file = null; // malformed multipart → reported as FILE_MISSING below
      }
    }

    const r = await handleUpload(getDb, {
      file,
      mode,
      sandboxSpeed: Number.isFinite(speed) && speed > 0 ? Math.min(speed, 600) : null,
      baseUrl: baseUrl(req),
    });
    return json(r.status, r.body);
  });
}

export async function GET() {
  return json(405, { ok: false, errors: [{ code: 'METHOD_NOT_ALLOWED', sheet: null, row: null, message: 'Use POST with multipart/form-data and an .xlsx file in the "file" field.' }] });
}
