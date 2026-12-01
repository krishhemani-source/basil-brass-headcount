// GET /api/events/:runId — full status JSON.
import { istDateTime, istTime } from '../core/time';
import { PERSONAS } from '../core/personas';
import type { Db } from '../db/pool';
import { virtualNow } from './sandbox';
import { getRun, loadGuests, type LoadedGuest } from '../db/repo';

export function liveStatus(g: LoadedGuest): string {
  if (g.finalStatus) return g.finalStatus;
  switch (g.answer) {
    case 'attending':
      return 'ATTENDING';
    case 'declined':
      return 'DECLINED';
    case 'unclear':
      return g.clarificationFailed ? 'UNCLEAR_FINAL' : g.sends.clarify ? 'AWAITING_CLARIFICATION' : 'UNCLEAR';
    default:
      return g.firstHumanReplyAt ? 'REPLY_PENDING' : g.sends.invite ? 'INVITED' : 'NOT_INVITED_YET';
  }
}

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

export async function buildStatus(db: Db, runId: string) {
  const run = await getRun(db, runId);
  if (!run) return null;
  const guests = await loadGuests(db, runId);
  const outbound = await db.query<{ target: string; kind: string; seq: number; status: string; subject: string; to_email: string; created_at: Date; sent_at: Date | null; provider: string; virtual_at: Date | null; body: string }>(
    'SELECT target, kind, seq, status, subject, to_email, created_at, sent_at, provider, virtual_at, body FROM outbound WHERE run_id=$1 ORDER BY id',
    [runId],
  );
  const ledgerRows = await db.query<{ id: string; guest_id: string | null; at: Date; virtual_at: Date | null; kind: string; reason: string }>(
    'SELECT id, guest_id, at, virtual_at, kind, reason FROM ledger WHERE run_id=$1 ORDER BY id',
    [runId],
  );
  const byKind: Record<string, number> = {};
  for (const l of ledgerRows) byKind[l.kind] = (byKind[l.kind] ?? 0) + 1;
  const emailsByKind: Record<string, number> = {};
  for (const o of outbound) if (o.status === 'sent') emailsByKind[o.kind] = (emailsByKind[o.kind] ?? 0) + 1;

  const projectedSeats = guests.filter((g) => g.answer === 'attending').reduce((s, g) => s + 1 + g.plusOnes, 0);
  const seatedFinal = guests.filter((g) => g.finalStatus === 'ATTENDING').reduce((s, g) => s + (g.finalCount ?? 0), 0);
  const closeAt = new Date(run.close_at).getTime();
  const sb = run.mode === 'sandbox';
  const nowMs = virtualNow(run, Date.now());
  const personas = sb ? new Map((await db.query<{ guest_id: string; persona: string }>('SELECT DISTINCT guest_id, persona FROM sim_replies WHERE run_id=$1', [runId])).map((r) => [r.guest_id, r.persona])) : new Map<string, string>();
  const plabel = new Map(PERSONAS.map((p) => [p.key, p.label]));

  return {
    ok: true,
    run_id: run.id,
    event_id: run.event_id,
    event_name: run.event_name,
    mode: run.mode,
    state: run.state,
    capacity: run.venue_capacity,
    reminder_gap_minutes: Number(run.reminder_gap_min),
    rsvp_window_minutes: Number(run.rsvp_window_min),
    host_email: run.host_email,
    created_at: iso(run.created_at),
    invites_sent_at: iso(run.t0),
    window_closes_at: iso(run.close_at),
    window_closes_at_ist: istDateTime(closeAt),
    closed_at: iso(run.closed_at),
    server_time: new Date(nowMs).toISOString(),
    clock: { kind: sb ? 'practice' : 'real', speed: sb ? Number(run.sandbox_speed ?? 30) : 1, now: new Date(nowMs).toISOString() },
    headcount: run.state === 'closed' ? seatedFinal : null,
    seats: {
      capacity: run.venue_capacity,
      used: run.state === 'closed' ? seatedFinal : Math.min(projectedSeats, run.venue_capacity),
      requested: projectedSeats,
    },
    report_available: run.state === 'closed' && !!run.report_text,
    warnings: run.warnings,
    guests: guests.map((g) => ({
      guest_id: g.guestId,
      name: g.name,
      email: g.email,
      vip: g.vip,
      status: liveStatus(g),
      party_size: g.answer === 'attending' ? 1 + g.plusOnes : 0,
      plus_ones: g.answer === 'attending' ? g.plusOnes : null,
      dietary: g.dietary.map((d) => ({ person: d.person, label: d.label, evidence: d.evidence })),
      opted_out: g.optedOut,
      evidence: g.answerEvidence,
      replied_at: iso(g.firstHumanReplyAt ? new Date(g.firstHumanReplyAt) : null),
      queue_time_ist: g.attendingSince ? istTime(g.attendingSince) : null,
      emails: { invite: g.sends.invite, reminders: g.sends.reminders, clarification: g.sends.clarify },
      why: g.why,
      persona: sb ? (plabel.get(personas.get(g.guestId) ?? '') ?? null) : null,
    })),
    emails: { total: outbound.length, sent_by_kind: emailsByKind, failed: outbound.filter((o) => o.status === 'failed').length, unknown: outbound.filter((o) => o.status === 'unknown').length },
    outbox: outbound.map((o) => ({ target: o.target, kind: o.kind, seq: o.seq, status: o.status, to: o.to_email, subject: o.subject, at: iso(o.virtual_at ?? o.sent_at ?? o.created_at), provider: o.provider, body: o.body })),
    ledger_summary: {
      total: ledgerRows.length,
      by_kind: byKind,
      entries: ledgerRows.map((l) => ({ id: Number(l.id), at: iso(l.virtual_at ?? l.at), at_ist: istTime(new Date(l.virtual_at ?? l.at).getTime()), guest_id: l.guest_id, kind: l.kind, reason: l.reason })),
    },
  };
}
