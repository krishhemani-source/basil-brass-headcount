'use client';
// Live event dashboard: countdown, seats, guests (with the reply quote behind each status),
// a human-readable activity feed (the ledger), the outbox, and the final report.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Icon } from '../../ui/icons';

interface Guest {
  guest_id: string; name: string; email: string; vip: boolean; status: string; party_size: number; plus_ones: number | null;
  dietary: { person: string; label: string; evidence: string }[]; opted_out: boolean; evidence: string | null; why: string | null;
  replied_at: string | null; queue_time_ist: string | null; persona: string | null;
  emails: { invite: boolean; reminders: number; clarification: boolean };
}
interface Entry { id: number; at: string; at_ist: string; guest_id: string | null; kind: string; reason: string }
interface Status {
  ok: boolean; run_id: string; event_id: string; event_name: string; mode: string; state: string; capacity: number;
  reminder_gap_minutes: number; rsvp_window_minutes: number; server_time: string; host_email: string;
  clock: { kind: 'real' | 'practice'; speed: number; now: string }; headcount: number | null;
  invites_sent_at: string; window_closes_at: string; seats: { capacity: number; used: number; requested: number };
  report_available: boolean; guests: Guest[]; warnings: { code: string; message: string }[];
  emails: { total: number; sent_by_kind: Record<string, number>; failed: number; unknown: number };
  outbox: { target: string; kind: string; seq: number; status: string; to: string; subject: string; at: string; provider: string; body: string }[];
  ledger_summary: { total: number; entries: Entry[] };
  errors?: { message: string }[];
}

// D-110: public pages mask guest emails.
const mask = (e: string) => {
  const [u, d] = e.split('@');
  return d ? `${u.slice(0, 1)}•••@${d}` : e;
};
const time = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true }) : '');
const dateTime = (iso?: string) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) + ' IST' : '—');
const initials = (name: string, id: string) => (name.replace(/[^\p{L}\s]/gu, '').trim() ? name.replace(/[^\p{L}\s]/gu, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() : id.slice(-2));

const STATUS: Record<string, { label: string; tone: string }> = {
  ATTENDING: { label: 'Attending', tone: 'ok' },
  DECLINED: { label: 'Declined', tone: 'bad' },
  WAITLISTED: { label: 'Waitlisted', tone: 'warn' },
  NO_REPLY: { label: 'No reply', tone: '' },
  INVITED: { label: 'Invited · awaiting reply', tone: 'info' },
  NOT_INVITED_YET: { label: 'Sending invite', tone: '' },
  REPLY_PENDING: { label: 'Reading reply…', tone: 'info' },
  UNCLEAR: { label: 'Unclear · asking', tone: 'warn' },
  AWAITING_CLARIFICATION: { label: 'Asked to clarify', tone: 'warn' },
  UNCLEAR_FINAL: { label: 'Still unclear', tone: 'warn' },
};
const statusChip = (s: string) => {
  const m = STATUS[s] ?? { label: s.replace(/_/g, ' ').toLowerCase(), tone: '' };
  return <span className={`chip ${m.tone}`}><span className="dot" />{m.label}</span>;
};

// The ledger, in plain words.
const KIND: Record<string, { label: string; tone: string; icon: (s?: number) => ReactNode }> = {
  run_created: { label: 'Event created', tone: 'brass', icon: Icon.flag },
  email_sent: { label: 'Email sent', tone: 'info', icon: Icon.mail },
  email_failed: { label: 'Email failed, will retry', tone: 'bad', icon: Icon.alert },
  email_unknown: { label: 'Email status unknown', tone: 'bad', icon: Icon.alert },
  email_suppressed: { label: 'Email held back', tone: '', icon: Icon.ban },
  email_received: { label: 'Reply received', tone: 'ok', icon: Icon.reply },
  reply_parsed: { label: 'Reply read', tone: '', icon: Icon.eye },
  status: { label: 'Status updated', tone: 'ok', icon: Icon.check },
  opt_out: { label: 'Asked to stop emails', tone: 'bad', icon: Icon.ban },
  unclear_ignored: { label: 'Unclear reply, kept earlier answer', tone: 'warn', icon: Icon.question },
  inbound_auto_reply: { label: 'Auto-reply ignored', tone: '', icon: Icon.reply },
  inbound_after_close: { label: 'Late reply ignored', tone: 'warn', icon: Icon.clock },
  inbound_wrong_sender: { label: 'Reply from wrong address ignored', tone: 'warn', icon: Icon.ban },
  inbound_host_thread: { label: 'Host reply logged', tone: '', icon: Icon.reply },
};
const kindOf = (k: string) => KIND[k] ?? { label: k.replace(/_/g, ' '), tone: '', icon: Icon.receipt };
const tidy = (kind: string, r: string) =>
  kind === 'email_sent' ? r.replace(/ via \w+:.*$/, '').replace(/^invite/, 'Invitation').replace(/^reminder/, 'Reminder').replace(/^clarify/, 'Follow-up question') : r;

function Countdown({ closeAt, anchor, speed, state }: { closeAt: string; anchor: { server: number; local: number }; speed: number; state: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), speed > 1 ? 250 : 1000);
    return () => clearInterval(t);
  }, [speed]);
  const left = new Date(closeAt).getTime() - (anchor.server + (now - anchor.local) * speed);
  if (state === 'closed') return <div className="countdown"><div className="t">Closed</div><div className="l">Final headcount ready</div></div>;
  if (left <= 0) return <div className="countdown"><div className="t">00:00</div><div className="l">RSVPs closed · finalising the headcount…</div></div>;
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  const s = Math.floor((left % 60_000) / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <div className="countdown">
      <div className="t">{h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`}</div>
      <div className="l">until RSVPs close · {time(closeAt)} IST{speed > 1 ? ` · practice clock ${speed}×` : ''}</div>
    </div>
  );
}

type Tab = 'guests' | 'activity' | 'emails' | 'report';
type Filter = 'all' | 'attending' | 'waiting' | 'attention' | 'declined';

export default function RunView({ runId, audit = false }: { runId: string; audit?: boolean }) {
  const [s, setS] = useState<Status | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const [anchor, setAnchor] = useState({ server: Date.now(), local: Date.now() });
  const [open, setOpen] = useState<number | null>(null);
  const [busyClock, setBusyClock] = useState(false);
  const [tab, setTab] = useState<Tab>(audit ? 'activity' : 'guests');
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    let stop = false;
    async function load() {
      try {
        const r = await fetch(`/api/events/${runId}`, { cache: 'no-store' });
        const j = (await r.json()) as Status;
        if (stop) return;
        if (!j.ok) setErr(j.errors?.[0]?.message ?? `Error ${r.status}`);
        else {
          setS(j);
          setErr(null);
          setAnchor({ server: new Date(j.server_time).getTime(), local: Date.now() });
          if (j.report_available) {
            const t = await fetch(`/api/events/${runId}/report`, { cache: 'no-store' });
            if (t.ok) setReport(await t.text());
          }
        }
      } catch (e) {
        if (!stop) setErr((e as Error).message);
      }
    }
    // D-106: an open dashboard nudges the clock (server throttles this to once per 15 s).
    let lastNudge = 0;
    async function nudge() {
      if (Date.now() - lastNudge < 4_000) return; // the server decides the real rate (15 s live, 3 s practice)
      lastNudge = Date.now();
      await fetch(`/api/events/${runId}/refresh`, { method: 'POST', cache: 'no-store' }).catch(() => {});
    }
    load();
    const id = setInterval(async () => {
      if (!audit) await nudge();
      await load();
    }, 4000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [runId, audit]);

  async function clock(body: { speed?: number; jump?: string }) {
    setBusyClock(true);
    await fetch(`/api/events/${runId}/clock`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
    await fetch(`/api/events/${runId}/refresh`, { method: 'POST' }).catch(() => {});
    const r = await fetch(`/api/events/${runId}`, { cache: 'no-store' }).then((x) => x.json()).catch(() => null);
    if (r?.ok) {
      setS(r);
      setAnchor({ server: new Date(r.server_time).getTime(), local: Date.now() });
    }
    setBusyClock(false);
  }

  const counts = useMemo(() => {
    const g = s?.guests ?? [];
    return {
      attending: g.filter((x) => x.status === 'ATTENDING').length,
      declined: g.filter((x) => x.status === 'DECLINED').length,
      waiting: g.filter((x) => ['INVITED', 'NOT_INVITED_YET', 'REPLY_PENDING', 'NO_REPLY'].includes(x.status)).length,
      attention: g.filter((x) => ['UNCLEAR', 'AWAITING_CLARIFICATION', 'UNCLEAR_FINAL', 'WAITLISTED'].includes(x.status)).length,
    };
  }, [s]);

  if (err && !s)
    return (
      <div className="card empty-state" style={{ marginTop: 40 }}>
        <h3>We couldn’t load this event</h3>
        <p>{err}</p>
        <a className="btn sm ghost" href="/">Back to start</a>
      </div>
    );
  if (!s)
    return (
      <div style={{ display: 'grid', gap: 14, marginTop: 30 }}>
        <div className="skeleton" style={{ height: 90 }} />
        <div className="skeleton" />
        <div className="skeleton" style={{ height: 260 }} />
      </div>
    );

  const seatsShown = s.state === 'closed' ? s.seats.used : s.seats.requested;
  const pct = Math.min(100, Math.round((seatsShown / s.capacity) * 100));
  const gs = s.guests.filter((g) =>
    filter === 'all' ? true
    : filter === 'attending' ? g.status === 'ATTENDING'
    : filter === 'declined' ? g.status === 'DECLINED'
    : filter === 'waiting' ? ['INVITED', 'NOT_INVITED_YET', 'REPLY_PENDING', 'NO_REPLY'].includes(g.status)
    : ['UNCLEAR', 'AWAITING_CLARIFICATION', 'UNCLEAR_FINAL', 'WAITLISTED'].includes(g.status),
  );
  const feed = s.ledger_summary.entries.slice().reverse();
  const names = new Map(s.guests.map((g) => [g.guest_id, g.name || g.guest_id]));

  return (
    <main>
      <section className="event-head placecard">
        <div>
          <div className="meta">
            <span className="chip outline mono">{s.event_id}</span>
            {s.mode === 'sandbox' ? <span className="chip brass">{Icon.flask(13)} Practice run</span> : <span className="chip basil">{Icon.mail(13)} Live event</span>}
            {s.state === 'closed' ? <span className="chip">Closed</span> : new Date(s.window_closes_at).getTime() <= new Date(s.server_time).getTime() ? <span className="chip warn">RSVPs closed · finalising</span> : <span className="chip ok live"><span className="dot" />Taking RSVPs</span>}
            {audit && <span className="chip info">{Icon.receipt(13)} Audit view</span>}
          </div>
          <h1>{s.event_name}</h1>
          <div className="small muted">
            Invites sent {dateTime(s.invites_sent_at)} · reminders every {s.reminder_gap_minutes} min · {s.guests.length} guests
          </div>
        </div>
        <Countdown closeAt={s.window_closes_at} anchor={anchor} speed={s.clock.speed} state={s.state} />
      </section>

      <section className="kpis">
        <div className="card kpi">
          <div className="l">{Icon.users(15)} Seats {s.state === 'closed' ? 'confirmed' : 'requested'}</div>
          <div className="n">{seatsShown}<small>of {s.capacity}</small></div>
          {s.capacity <= 120 ? (
            <div className="seats" aria-label={`${seatsShown} of ${s.capacity} seats`}>
              {Array.from({ length: s.capacity }, (_, i) => <span key={i} className={`seat ${i < seatsShown ? 'on' : ''}`} />)}
              {seatsShown > s.capacity && <span className="chip bad" style={{ marginLeft: 6 }}>+{seatsShown - s.capacity} over</span>}
            </div>
          ) : (
            <div className="bar"><div style={{ width: `${pct}%` }} /></div>
          )}
        </div>
        <div className="card kpi">
          <div className="l">{Icon.check(15)} Attending</div>
          <div className="n">{counts.attending}</div>
          <div className="sub">{counts.declined} declined</div>
        </div>
        <div className="card kpi">
          <div className="l">{Icon.clock(15)} Waiting on</div>
          <div className="n">{counts.waiting}</div>
          <div className="sub">{s.emails.sent_by_kind.reminder ?? 0} reminder{(s.emails.sent_by_kind.reminder ?? 0) === 1 ? '' : 's'} sent</div>
        </div>
        <div className="card kpi">
          <div className="l">{Icon.question(15)} Needs attention</div>
          <div className="n">{counts.attention}</div>
          <div className="sub">{s.emails.sent_by_kind.clarify ?? 0} follow-up{(s.emails.sent_by_kind.clarify ?? 0) === 1 ? '' : 's'} sent</div>
        </div>
      </section>

      {s.warnings?.length > 0 && (
        <div className="panel warn" style={{ marginTop: 0 }}>
          <h3>{Icon.alert(16)} Notes from your upload</h3>
          <ul className="issues">{s.warnings.map((w, i) => <li key={i}><span className="where">{w.code}</span><span>{w.message}</span></li>)}</ul>
        </div>
      )}

      <div className="layout">
      <div className="main-col">
      <div className="tabs" role="tablist">
        {([
          ['guests', 'Guests', s.guests.length],
          ['activity', 'Activity', s.ledger_summary.total],
          ['emails', 'Emails', s.outbox.length],
          ['report', 'Final report', null],
        ] as [Tab, string, number | null][]).map(([k, label, n]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {label}{n !== null && <span className="count">{n}</span>}
          </button>
        ))}
      </div>

      <div className="tab-body">
        {tab === 'guests' && (
          <>
            <div className="toolbar">
              <div className="filters" role="group" aria-label="Filter guests">
                {([['all', `All ${s.guests.length}`], ['attending', `Attending ${counts.attending}`], ['waiting', `Waiting ${counts.waiting}`], ['attention', `Needs attention ${counts.attention}`], ['declined', `Declined ${counts.declined}`]] as [Filter, string][]).map(([k, l]) => (
                  <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>
                ))}
              </div>
            </div>
            <div className="glist">
              {gs.length === 0 && <div className="card empty-state">No guests in this view.</div>}
              {gs.map((g) => (
                <div className="card guest" key={g.guest_id}>
                  <div className={`avatar ${g.vip ? 'vip' : ''}`} title={g.vip ? 'VIP' : undefined}>{initials(g.name, g.guest_id)}</div>
                  <div className="who">
                    <strong>{g.name || g.guest_id} {g.vip && <span className="chip brass" style={{ marginLeft: 4 }}>{Icon.star(12)} VIP</span>}</strong>
                    <span className="small">{g.guest_id} · {mask(g.email)}</span>
                    <div className="trail" title={`Invite${g.emails.reminders ? `, ${g.emails.reminders} reminder(s)` : ''}${g.emails.clarification ? ', follow-up' : ''}`}>
                      <i className={g.emails.invite ? 'on' : ''} />
                      <i className={g.emails.reminders >= 1 ? 'on' : ''} />
                      <i className={g.emails.reminders >= 2 ? 'on' : ''} />
                      <i className={g.emails.clarification ? 'on' : ''} />
                    </div>
                  </div>
                  <div className="state">
                    {statusChip(g.status)}
                    {g.party_size > 0 && <span className="party">Party of {g.party_size}{g.queue_time_ist ? ` · replied ${g.queue_time_ist}` : ''}</span>}
                    {g.opted_out && <span className="chip">{Icon.ban(12)} No more emails</span>}
                    {g.persona && <span className="chip outline small" title="Simulated guest">{Icon.flask(11)} {g.persona}</span>}
                  </div>
                  <div className="evid">
                    {g.why ? <div className="quote">{g.why}</div> : g.evidence ? <div className="quote">“{g.evidence}”</div> : <div className="quote empty">{g.replied_at ? 'Reply received' : 'No reply yet'}</div>}
                    {g.dietary.length > 0 && (
                      <div className="tags">
                        {g.dietary.map((d, i) => <span key={i} className="chip basil" title={`“${d.evidence}”`}>{d.label}{d.person === 'plus_one' ? ' · guest' : ''}</span>)}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === 'activity' && (
          <div className="card">
            <ul className="feed">
              {feed.map((l) => {
                const k = kindOf(l.kind);
                return (
                  <li key={l.id}>
                    <span className={`ic ${k.tone}`}>{k.icon(16)}</span>
                    <div>
                      <div className="what">{k.label}{l.guest_id && <span className="g">{names.get(l.guest_id) ?? l.guest_id}</span>}</div>
                      <div className="why">{tidy(l.kind, l.reason)}</div>
                    </div>
                    <span className="when">{time(l.at)}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {tab === 'emails' && (
          <div className="card scroll">
            {s.outbox.length === 0 ? <div className="empty-state">No emails yet.</div> : (
              <table className="tbl">
                <thead><tr><th>Time</th><th>To</th><th>Email (click to read)</th><th>Status</th></tr></thead>
                <tbody>
                  {s.outbox.slice().reverse().flatMap((o, i) => [
                    <tr key={i} className="clickable" onClick={() => setOpen(open === i ? null : i)}>
                      <td className="small" style={{ whiteSpace: 'nowrap' }}>{time(o.at)}</td>
                      <td className="small">{o.target === 'HOST' ? <b>Host</b> : <>{names.get(o.target) ?? o.target}<div className="muted">{mask(o.to)}</div></>}</td>
                      <td className="small">{o.subject}</td>
                      <td>
                        <span className={`chip ${o.status === 'sent' ? 'ok' : o.status === 'failed' || o.status === 'unknown' ? 'bad' : ''}`}>
                          {o.status === 'sent' ? (o.provider === 'log' ? 'Logged only' : o.provider === 'outbox' ? 'Simulated' : 'Delivered to Gmail') : o.status === 'suppressed' ? 'Held back' : o.status}
                        </span>
                      </td>
                    </tr>,
                    ...(open === i ? [<tr key={`b${i}`}><td colSpan={4} style={{ background: 'var(--paper)' }}><pre className="report" style={{ padding: 6 }}>{o.body}</pre></td></tr>] : []),
                  ])}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'report' && (
          <div className="card">
            {report ? <pre className="report">{report}</pre> : (
              <div className="empty-state">
                <div style={{ color: 'var(--brass)', marginBottom: 8 }}>{Icon.receipt(28)}</div>
                <h3>The final headcount appears here</h3>
                <p className="small">As soon as RSVPs close at {dateTime(s.window_closes_at)}, seats are allocated and the report is emailed to the host.</p>
              </div>
            )}
          </div>
        )}
      </div>
      </div>
      <aside className="side">
        {s.mode === 'sandbox' && s.state !== 'closed' && (
          <div className="card side-card practice">
            <div className="eyebrow" style={{ color: 'var(--brass)' }}>{Icon.flask(13)} Practice clock</div>
            <p className="small" style={{ margin: '6px 0 10px' }}>Simulated guests reply on a sped-up clock. Nothing is emailed.</p>
            <div className="filters" role="group" aria-label="Clock speed">
              {[10, 30, 60, 120].map((v) => (
                <button key={v} aria-pressed={s.clock.speed === v} disabled={busyClock} onClick={() => clock({ speed: v })}>{v}×</button>
              ))}
            </div>
            <button className="btn sm brass block" style={{ marginTop: 12 }} disabled={busyClock} onClick={() => clock({ jump: 'close' })}>
              {Icon.clock(14)} Skip to the deadline
            </button>
          </div>
        )}
        {s.state === 'closed' && (
          <div className="card side-card done">
            <div className="eyebrow">Final headcount</div>
            <div className="big">{s.headcount ?? s.seats.used}<small> of {s.capacity} seats</small></div>
            <p className="small" style={{ margin: '4px 0 12px' }}>Report emailed to the host. The caterer is never contacted by this app.</p>
            <button className="btn sm block" onClick={() => setTab('report')}>{Icon.receipt(14)} View the report</button>
          </div>
        )}
        <div className="card side-card">
          <div className="eyebrow">Event details</div>
          <dl className="facts">
            <dt>Venue capacity</dt><dd>{s.capacity} seats</dd>
            <dt>Guests invited</dt><dd>{s.guests.length} ({s.guests.filter((g) => g.vip).length} VIP)</dd>
            <dt>RSVPs close</dt><dd>{dateTime(s.window_closes_at)}</dd>
            <dt>Reminders</dt><dd>every {s.reminder_gap_minutes} min, at most 2</dd>
            <dt>Host</dt><dd>{mask(s.host_email)}</dd>
          </dl>
        </div>
        <div className="card side-card">
          <div className="eyebrow">How seats are decided</div>
          <ol className="rules">
            <li><b>VIPs first</b>, then everyone else in the order they said yes.</li>
            <li><b>Whole parties only.</b> If a party doesn&rsquo;t fit, the next one that does is seated.</li>
            <li><b>Unclear?</b> One friendly question, never a guess.</li>
            <li><b>Proof for every fact.</b> Each answer is a quote from the guest&rsquo;s own reply.</li>
            <li><b>&ldquo;Stop&rdquo; means stop.</b> No more emails, ever.</li>
          </ol>
        </div>
        <div className="card side-card">
          <div className="eyebrow">Links</div>
          <ul className="links">
            <li><a href={`/api/events/${s.run_id}/report`} target="_blank" rel="noreferrer">{Icon.receipt(14)} Final report (text)</a></li>
            <li><a href={`/runs/${s.run_id}/audit`}>{Icon.eye(14)} Audit trail</a></li>
            <li><a href={`/api/events/${s.run_id}`} target="_blank" rel="noreferrer">{Icon.sheet(14)} Status data (JSON)</a></li>
          </ul>
        </div>
      </aside>
      </div>
    </main>
  );
}
