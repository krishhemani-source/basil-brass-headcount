// Runs the reply-reader evals and stores the result for the /evals page.
//   npm run evals            → rule-based reader (free, instant)
//   npm run evals -- gemini  → Gemini (uses ~46 requests of your free daily quota)
import { CASES } from '../evals/cases';
import { callGemini, geminiModel } from '../lib/ai/gemini';
import { ruleParse } from '../lib/core/ruleParser';
import { getDb } from '../lib/db/pool';
import { runCases, summarise } from '../lib/evals/score';

const which = process.argv[2] === 'gemini' ? 'gemini' : 'rules';

(async () => {
  const read = which === 'gemini' ? callGemini : async (t: string, a: Parameters<typeof ruleParse>[1]) => ruleParse(t, a);
  const results = await runCases(CASES, read, {
    delayMs: which === 'gemini' ? 4_500 : 0, // stay under free-tier requests-per-minute
    onProgress: (i) => which === 'gemini' && process.stdout.write(`\r${i}/${CASES.length}`),
  });
  const s = summarise(results);
  console.log(`\n${which}${which === 'gemini' ? ` (${geminiModel()})` : ''}: ${s.all_correct}/${s.cases} replies fully correct`);
  for (const [f, v] of Object.entries(s.by_field)) console.log(`  ${f.padEnd(10)} ${v.correct}/${v.scored}`);
  for (const r of results.filter((r) => !r.ok)) console.log(`  ✗ ${r.id} ${JSON.stringify(r.text).slice(0, 60)} → ${r.error ?? JSON.stringify(r.got)}`);
  try {
    const db = await getDb();
    await db.query('INSERT INTO eval_runs (parser, model, summary, rows) VALUES ($1,$2,$3,$4)', [which, which === 'gemini' ? geminiModel() : null, JSON.stringify(s), JSON.stringify(results)]);
    console.log('saved for the /evals page');
  } catch (e) {
    console.log('not saved (database unavailable):', (e as Error).message);
  }
  process.exit(0);
})();
