// D-13: no route ever returns a 500. Bad input → 4xx from the handler itself;
// anything unexpected → 503 with a readable message, and the app keeps running.
import { DbConfigError } from './db/pool';

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export async function safe(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    const err = e as Error;
    console.error('[route error]', err);
    if (err instanceof DbConfigError) {
      return json(503, { ok: false, errors: [{ code: 'DB_NOT_CONFIGURED', sheet: null, row: null, message: err.message }] });
    }
    return json(503, {
      ok: false,
      errors: [{ code: 'TEMPORARILY_UNAVAILABLE', sheet: null, row: null, message: `The server hit a problem and did not finish this request: ${err?.message?.slice(0, 200) ?? 'unknown error'}. Please try again.` }],
    });
  }
}

/** Public base URL for links in emails (APP_BASE_URL wins; else the request's own host). */
export function baseUrl(req: Request): string {
  if (process.env.APP_BASE_URL) return process.env.APP_BASE_URL.replace(/\/$/, '');
  const h = req.headers;
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const proto = h.get('x-forwarded-proto') ?? (host?.startsWith('localhost') ? 'http' : 'https');
  if (host) return `${proto}://${host}`;
  return new URL(req.url).origin;
}
