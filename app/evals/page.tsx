// /evals — how accurately each reply reader extracts facts from 46 labelled, tricky replies.
// The rule-based reader is scored live on every visit (it's instant and free).
// The AI reader is scored by `npm run evals -- gemini` and its latest stored run is shown.
import { CASES } from '@/evals/cases';
import { ruleParse } from '@/lib/core/ruleParser';
import { getDb } from '@/lib/db/pool';
import { FIELDS, runCases, summarise, type CaseResult, type Field, type Summary } from '@/lib/evals/score';
import { Icon } from '../ui/icons';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const FIELD_LABEL: Record<Field, string> = { intent: 'Coming or not', plus_ones: 'Party size', dietary: 'Dietary needs', opt_out: 'Stop requests' };

interface Stored { ran_at: Date; model: string | null; summary: Summary; rows: CaseResult[] }

async function latestAi(): Promise<Stored | null> {
  try {
    const db = await getDb();
    const [r] = await db.query<Stored>(`SELECT ran_at, model, summary, rows FROM eval_runs WHERE parser='gemini' ORDER BY id DESC LIMIT 1`);
    return r ?? null;
  } catch {
    return null;
  }
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

function Scorecard({ title, sub, s, tone }: { title: string; sub: string; s: Summary | null; tone: 'basil' | 'brass' }) {
  return (
    <div className="card pad">
      <div className="eyebrow" style={{ color: tone === 'brass' ? 'var(--brass)' : 'var(--basil)' }}>{title}</div>
      {s ? (
        <>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, margin: '8px 0 2px' }}>
            <span style={{ font: '400 52px/1 var(--serif)' }}>{pct(s.all_correct, s.cases)}%</span>
            <span className="muted small">{s.all_correct} of {s.cases} replies fully right</span>
          </div>
          <p className="small muted" style={{ marginBottom: 16 }}>{sub}</p>
          <div style={{ display: 'grid', gap: 12 }}>
            {FIELDS.map((f) => {
              const v = s.by_field[f];
              return (
                <div key={f}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5 }}>
                    <span>{FIELD_LABEL[f]}</span>
                    <span className="muted">{v.correct}/{v.scored}</span>
                  </div>
                  <div className="bar" style={{ marginTop: 5 }}>
                    <div style={{ width: `${pct(v.correct, v.scored)}%`, background: tone === 'brass' ? 'linear-gradient(90deg, var(--brass), var(--brass-2))' : undefined }} />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div style={{ padding: '18px 0 4px' }}>
          <p style={{ font: '400 22px/1.3 var(--serif)', margin: '0 0 6px' }}>Not run yet</p>
          <p className="small muted" style={{ margin: 0 }}>{sub}</p>
        </div>
      )}
    </div>
  );
}

const show = (r: CaseResult['got'] | CaseResult['expected'] | null) => {
  if (!r) return '—';
  const parts = [r.intent.replace('_', ' ')];
  if (r.intent === 'attending' && r.plus_ones !== undefined) parts.push(r.plus_ones === null ? 'party ?' : `party ${1 + r.plus_ones}`);
  if (r.dietary?.length) parts.push(r.dietary.join(', ').replace(/plus_one:/g, 'guest’s ').replace(/guest:/g, ''));
  if (r.opt_out) parts.push('stop emails');
  return parts.join(' · ');
};

export default async function EvalsPage() {
  const rules = await runCases(CASES, async (t, a) => ruleParse(t, a));
  const rs = summarise(rules);
  const ai = await latestAi();
  const aiById = new Map((ai?.rows ?? []).map((r) => [r.id, r]));

  return (
    <main>
      <section className="event-head" style={{ gridTemplateColumns: '1fr' }}>
        <div>
          <div className="eyebrow">Reply accuracy</div>
          <h1>How well do we read replies?</h1>
          <p className="muted" style={{ maxWidth: 680, margin: 0 }}>
            {CASES.length} real-world replies, each written to be tricky: “no problem” that means yes, “probably” that isn’t, dietary needs that belong to a companion, Hinglish, typos, even a
            reply that tries to give itself VIP seats. Every fact must be backed by a quote from the reply, or it’s thrown away.
          </p>
        </div>
      </section>

      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 }}>
        <Scorecard
          title="AI reader (Gemini)"
          tone="brass"
          s={ai?.summary ?? null}
          sub={ai ? `${ai.model} · scored ${new Date(ai.ran_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST` : 'Runs once a Gemini API key is added: npm run evals -- gemini'}
        />
        <Scorecard title="Backup word rules" tone="basil" s={rs} sub="Used when the AI is unavailable or at the RSVP deadline · scored live just now" />
      </section>

      <div className="tabs" style={{ marginTop: 28 }}><button aria-selected="true">Every reply</button></div>
      <div className="card scroll" style={{ marginTop: 16 }}>
        <table className="tbl">
          <thead>
            <tr><th>Reply</th><th>Correct answer</th><th>AI</th><th>Rules</th></tr>
          </thead>
          <tbody>
            {rules.map((r) => {
              const a = aiById.get(r.id);
              return (
                <tr key={r.id}>
                  <td style={{ minWidth: 240 }}>
                    <div className="serif" style={{ fontStyle: 'italic', fontSize: 15 }}>“{r.text.split('\n')[0]}”{r.text.includes('\n') ? ' …' : ''}</div>
                    <div className="small muted">{r.id} · {r.tests}{CASES.find((c) => c.id === r.id)?.asked ? ' · after we asked a follow-up' : ''}</div>
                  </td>
                  <td className="small">{show(r.expected)}</td>
                  <td className="small">{a ? <span className={`chip ${a.ok ? 'ok' : 'bad'}`}>{a.ok ? Icon.check(12) : Icon.x(12)} {a.ok ? 'right' : show(a.got)}</span> : <span className="muted">—</span>}</td>
                  <td className="small"><span className={`chip ${r.ok ? 'ok' : 'bad'}`}>{r.ok ? Icon.check(12) : Icon.x(12)} {r.ok ? 'right' : show(r.got)}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </main>
  );
}
