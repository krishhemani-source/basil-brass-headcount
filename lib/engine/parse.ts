// Turns a cleaned reply into a RawParse.
//   Gemini first (when GEMINI_API_KEY is set), with a cache (D-77);
//   on failure the caller retries later; after 2 failures, or at close, the rule parser (D-75, D-76).
import { createHash } from 'node:crypto';
import { callGemini, GeminiError, geminiConfigured, geminiModel, PARSER_VERSION } from '../ai/gemini';
import { ruleParse } from '../core/ruleParser';
import type { ClarifyAsk, RawParse } from '../core/types';
import type { Db } from '../db/pool';

export const MAX_AI_FAILURES = 2;

export interface ParseOutcome {
  raw: RawParse;
  parser: 'rules' | 'gemini';
  model: string | null;
  cached?: boolean;
  note?: string;
}
export type ParseResult = ParseOutcome | { failed: true; error: string; rateLimited: boolean };

export function rulesOutcome(text: string, asked: ClarifyAsk | null, note?: string): ParseOutcome {
  return { raw: ruleParse(text, asked), parser: 'rules', model: null, note };
}

export function cacheKey(text: string, asked: ClarifyAsk | null, model: string): string {
  const norm = text.replace(/\s+/g, ' ').trim().toLowerCase();
  return createHash('sha256').update(`${PARSER_VERSION}|${model}|${asked ?? '-'}|${norm}`).digest('hex');
}

/** One attempt. Never throws: a failure is returned so the tick can back off. */
export async function parseReply(db: Db | null, text: string, asked: ClarifyAsk | null, opts: { forceRules?: boolean; why?: string } = {}): Promise<ParseResult> {
  if (opts.forceRules) return rulesOutcome(text, asked, opts.why);
  if (!geminiConfigured()) return rulesOutcome(text, asked, 'GEMINI_API_KEY not set');
  if (!text.trim()) return rulesOutcome(text, asked, 'empty reply');
  const model = geminiModel();
  const key = cacheKey(text, asked, model);
  if (db) {
    const [hit] = await db.query<{ output: RawParse | string }>('SELECT output FROM parse_cache WHERE key=$1', [key]);
    if (hit) return { raw: typeof hit.output === 'string' ? JSON.parse(hit.output) : hit.output, parser: 'gemini', model, cached: true };
  }
  try {
    const raw = await callGemini(text, asked);
    if (db) await db.query('INSERT INTO parse_cache (key, output) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', [key, JSON.stringify(raw)]);
    return { raw, parser: 'gemini', model };
  } catch (e) {
    const g = e instanceof GeminiError ? e : new GeminiError((e as Error).message ?? 'unknown', false);
    return { failed: true, error: g.message, rateLimited: g.rateLimited };
  }
}

/** Wait before the next AI try: 30 s, then longer if Gemini said "too many requests". */
export function backoffMs(attempt: number, rateLimited: boolean): number {
  return rateLimited ? 60_000 * 2 ** Math.max(0, attempt - 1) : 30_000;
}
