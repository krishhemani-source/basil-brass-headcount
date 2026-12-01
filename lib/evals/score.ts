// Scores a reply reader against the labelled cases. Pure: no network, no DB.
// Each reply is cleaned exactly like production (quotes/signatures stripped) and every
// result goes through checkParse(), so we score what the app would actually use.
import { checkParse } from '../core/evidence';
import { cleanReply } from '../core/replyCleaner';
import type { CheckedParse, ClarifyAsk, RawParse } from '../core/types';
import type { EvalCase } from '../../evals/cases';

export type Field = 'intent' | 'plus_ones' | 'dietary' | 'opt_out';
export const FIELDS: Field[] = ['intent', 'plus_ones', 'dietary', 'opt_out'];

export interface CaseResult {
  id: string;
  text: string;
  tests: string;
  expected: { intent: string; plus_ones: number | null | undefined; dietary: string[] | undefined; opt_out: boolean };
  got: { intent: string; plus_ones: number | null; dietary: string[]; opt_out: boolean } | null;
  fields: Partial<Record<Field, boolean>>; // a field is missing when it isn't scored for this case
  ok: boolean;
  error?: string;
  dropped?: number;
}

export interface Summary {
  cases: number;
  all_correct: number;
  by_field: Record<Field, { correct: number; scored: number }>;
}

const dietKey = (p: CheckedParse) => p.dietary.map((d) => `${d.person}:${d.label}`).sort();

export function scoreCase(c: EvalCase, raw: RawParse | null, error?: string): CaseResult {
  const expected = { intent: c.intent, plus_ones: c.plusOnes, dietary: c.dietary, opt_out: !!c.optOut };
  if (!raw) return { id: c.id, text: c.text, tests: c.tests, expected, got: null, fields: { intent: false, opt_out: false }, ok: false, error };
  const text = cleanReply(c.text);
  const { parse, dropped } = checkParse(raw, text);
  const got = { intent: parse.intent, plus_ones: parse.plusOnes, dietary: dietKey(parse), opt_out: parse.optOut };
  const fields: CaseResult['fields'] = { intent: got.intent === c.intent, opt_out: got.opt_out === !!c.optOut };
  if (c.intent === 'attending' && c.plusOnes !== undefined) fields.plus_ones = got.intent === 'attending' && got.plus_ones === c.plusOnes;
  if (c.intent === 'attending' && c.dietary !== undefined) fields.dietary = JSON.stringify(got.dietary) === JSON.stringify([...c.dietary].sort());
  return { id: c.id, text: c.text, tests: c.tests, expected, got, fields, ok: Object.values(fields).every(Boolean), dropped: dropped.length };
}

export function summarise(results: CaseResult[]): Summary {
  const by_field = Object.fromEntries(FIELDS.map((f) => [f, { correct: 0, scored: 0 }])) as Summary['by_field'];
  for (const r of results)
    for (const f of FIELDS)
      if (r.fields[f] !== undefined) {
        by_field[f].scored++;
        if (r.fields[f]) by_field[f].correct++;
      }
  return { cases: results.length, all_correct: results.filter((r) => r.ok).length, by_field };
}

export async function runCases(
  cases: EvalCase[],
  read: (text: string, asked: ClarifyAsk | null) => Promise<RawParse>,
  opts: { delayMs?: number; onProgress?: (i: number) => void } = {},
): Promise<CaseResult[]> {
  const out: CaseResult[] = [];
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    let last: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        out.push(scoreCase(c, await read(cleanReply(c.text), c.asked ?? null)));
        last = null;
        break;
      } catch (e) {
        last = e as Error; // e.g. "model busy (503)": wait and retry, it isn't a reading mistake
        if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs! * 2));
      }
    }
    if (last) out.push(scoreCase(c, null, last.message.slice(0, 200)));
    opts.onProgress?.(i + 1);
    if (opts.delayMs && i < cases.length - 1) await new Promise((r) => setTimeout(r, opts.delayMs));
  }
  return out;
}
