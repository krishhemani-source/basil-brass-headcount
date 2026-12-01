'use client';
import { useRef, useState } from 'react';
import { Icon } from './ui/icons';
import { Ornament, Sprig } from './ui/Ornaments';

interface Issue { code: string; sheet: string | null; row: number | null; message: string }
interface UploadResponse {
  ok: boolean;
  run_id?: string;
  event_id?: string | null;
  guests?: number;
  invites_scheduled_at?: string;
  window_closes_at?: string;
  invites?: { sent: number; failed: number; pending: number; provider: string };
  errors?: Issue[];
  warnings?: Issue[];
  rejection_email?: string;
  mode?: string;
}

const ist = (iso?: string) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) + ' IST' : '');
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`);

function Issues({ items }: { items: Issue[] }) {
  return (
    <ul className="issues">
      {items.map((e, i) => (
        <li key={i}>
          <span className="where">{e.sheet ? `${e.sheet}${e.row ? ` · row ${e.row}` : ''}` : e.row ? `row ${e.row}` : 'file'}</span>
          <span>
            {e.message} <span className="code">{e.code}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

const STEPS = [
  { t: 'Upload your list', d: 'One Excel file: guests on one sheet, event details on the other. We check every row before anything is sent.' },
  { t: 'We invite & remind', d: 'Personal invites go out at once. Gentle reminders follow, only to people who haven’t answered.' },
  { t: 'Replies, understood', d: 'Guests answer in their own words. Each fact we take is backed by a quote from their reply.' },
  { t: 'Your final headcount', d: 'When RSVPs close, seats are allocated fairly and you get a report with a receipt for every seat.' },
];

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [sandbox, setSandbox] = useState(false);
  const [speed, setSpeed] = useState(30);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [res, setRes] = useState<{ status: number; body: UploadResponse } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function upload() {
    setBusy(true);
    setRes(null);
    try {
      const fd = new FormData();
      if (file) fd.append('file', file);
      const q = sandbox ? `?mode=sandbox&speed=${speed}` : '';
      const r = await fetch(`/api/events${q}`, { method: 'POST', body: fd });
      const body = (await r.json().catch(() => ({ ok: false, errors: [{ code: 'BAD_RESPONSE', sheet: null, row: null, message: `The server answered with an unexpected response (${r.status}). Please try again.` }] }))) as UploadResponse;
      setRes({ status: r.status, body });
      if (body.ok && body.run_id && !(body.warnings?.length)) setTimeout(() => (window.location.href = `/runs/${body.run_id}`), 1400);
    } catch (e) {
      setRes({ status: 0, body: { ok: false, errors: [{ code: 'NETWORK', sheet: null, row: null, message: `Couldn't reach the server: ${(e as Error).message}` }] } });
    } finally {
      setBusy(false);
    }
  }

  const errs = res && !res.body.ok ? res.body.errors ?? [] : [];

  return (
    <main>
      <section className="hero">
        <Sprig className="right" />
        <Sprig className="left" />
        <div>
          <div className="eyebrow">RSVPs, handled</div>
          <h1>
            Every seat, <em>accounted for.</em>
          </h1>
          <p className="lede">
            Drop in your guest list. We send the invitations, follow up politely, read every reply, and hand you a final headcount you can trust, with the guest’s own words behind every seat.
          </p>
          <div className="trust">
            <span>{Icon.shield(16)} Never emails anyone twice</span>
            <span>{Icon.receipt(16)} A receipt for every decision</span>
            <span>{Icon.ban(16)} “Stop” means stop</span>
          </div>
        </div>

        <div className="invite">
          <div className="eyebrow">New event</div>
          <h2>Upload your guest list</h2>
          <p className="small muted" style={{ margin: 0 }}>
            An .xlsx file with a <b>Guests</b> sheet and an <b>Event</b> sheet. <a href="/api/template">Download the template</a>
          </p>

          <div
            className={`drop ${over ? 'over' : ''}`}
            role="button"
            tabIndex={0}
            onClick={() => input.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              if (e.dataTransfer.files[0]) {
                setFile(e.dataTransfer.files[0]);
                setRes(null);
              }
            }}
          >
            <input ref={input} type="file" accept=".xlsx" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setRes(null); }} />
            <div className="icon">{file ? Icon.sheet(22) : Icon.upload(22)}</div>
            {file ? (
              <>
                <div className="file">{file.name}</div>
                <div className="small muted">{kb(file.size)} · click to choose another</div>
              </>
            ) : (
              <>
                <div style={{ fontWeight: 600 }}>Drop your Excel file here</div>
                <div className="small muted">or click to browse</div>
              </>
            )}
          </div>

          <div className="seg" role="group" aria-label="Run type">
            <button type="button" aria-pressed={!sandbox} onClick={() => setSandbox(false)}>
              <strong>Live event</strong>
              <span>Real emails to real guests</span>
            </button>
            <button type="button" aria-pressed={sandbox} onClick={() => setSandbox(true)}>
              <strong>Practice run</strong>
              <span>Simulated guests, nothing sent</span>
            </button>
          </div>
          {sandbox ? (
            <>
              <p className="note warn">{Icon.flask(16)} Practice run: no one will be emailed. Simulated guests reply on a sped-up clock.</p>
              <label className="range">
                Clock speed
                <input type="range" min={5} max={120} step={5} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
                <span className="mono">{speed}×</span>
              </label>
            </>
          ) : (
            <p className="note">{Icon.mail(16)} Invitations go out the moment you upload.</p>
          )}

          <button className={`btn block ${sandbox ? 'brass' : ''}`} onClick={upload} disabled={busy || !file}>
            {busy ? 'Checking your list…' : sandbox ? 'Start practice run' : 'Send invitations'}
            {!busy && Icon.arrow(16)}
          </button>

          {res && !res.body.ok && (
            <div className="panel bad" role="alert">
              <h3>
                {Icon.alert(16)} {errs.length === 1 ? 'One thing to fix' : `${errs.length} things to fix`} before we can send anything
              </h3>
              <Issues items={errs} />
              {res.body.rejection_email?.startsWith('sent') && <p className="small muted" style={{ margin: '10px 0 0' }}>We’ve also emailed this list to the host.</p>}
            </div>
          )}
          {res && (res.body.warnings?.length ?? 0) > 0 && (
            <div className="panel warn">
              <h3>{Icon.alert(16)} Worth a look</h3>
              <Issues items={res.body.warnings!} />
            </div>
          )}
          {res && res.body.ok && (
            <div className="panel ok">
              <h3>
                {Icon.check(16)} {res.body.mode === 'sandbox' ? 'Practice run started' : `${res.body.invites?.sent ?? 0} invitations sent`}
              </h3>
              <p className="small" style={{ margin: '0 0 10px' }}>
                {res.body.event_id} · {res.body.guests} guests · RSVPs close {ist(res.body.window_closes_at)}
                {res.body.invites?.failed ? ` · ${res.body.invites.failed} will be retried` : ''}
              </p>
              <a className="btn sm" href={`/runs/${res.body.run_id}`}>Open the live dashboard {Icon.arrow(14)}</a>
            </div>
          )}
        </div>
      </section>

      <Ornament />
      <section className="steps" style={{ marginTop: 28 }}>
        {STEPS.map((s, i) => (
          <div className="step" key={s.t}>
            <div className="n">0{i + 1}</div>
            <h3>{s.t}</h3>
            <p>{s.d}</p>
          </div>
        ))}
      </section>

      <section className="promises">
        <div className="card promise">
          <div className="ic">{Icon.star(18)}</div>
          <h3>VIPs come first</h3>
          <p>When seats are tight, VIPs are seated first, then everyone else in the order they replied. Whole parties only, never split.</p>
        </div>
        <div className="card promise">
          <div className="ic">{Icon.question(18)}</div>
          <h3>Unclear? We ask once</h3>
          <p>“Maybe” or “bringing the family” gets one friendly follow-up asking exactly what’s missing, never a guess.</p>
        </div>
        <div className="card promise">
          <div className="ic">{Icon.receipt(18)}</div>
          <h3>Nothing is hidden</h3>
          <p>Every email, reply and decision is written to a permanent log you can open from the report.</p>
        </div>
      </section>

      <Ornament />
      <section className="under">
        <div>
          <div className="eyebrow">Under the hood</div>
          <h2>Built to be checked</h2>
          <p className="muted small" style={{ maxWidth: 380 }}>
            Every email, reply and decision is written to a permanent, append-only log. Nothing is ever sent twice: each email has a unique key in the database.
          </p>
        </div>
        <div className="under-grid">
          <a className="card under-card" href="/evals">{Icon.flask(18)}<b>Reply accuracy</b><span>46 tricky replies, scored for the AI and the backup rules</span></a>
          <a className="card under-card" href="/api/health">{Icon.shield(18)}<b>System status</b><span>Database, Gmail sending and inbox, AI key, cron secret</span></a>
          <a className="card under-card" href="/api/template">{Icon.download(18)}<b>Excel template</b><span>The exact columns the upload expects</span></a>
          <div className="card under-card">{Icon.sheet(18)}<b>Open API</b>
            <span className="mono small">POST /api/events<br />GET /api/events/:id<br />GET /api/events/:id/report<br />GET /api/tick?key=…<br />GET /api/health</span>
          </div>
        </div>
      </section>
    </main>
  );
}
