import type { DietaryEntry, GuestState, RunInfo } from '../core/types';
import type { ValidEvent, ValidGuest } from '../core/validator';
import type { Db } from './pool';

const ms = (d: unknown): number | null => (d === null || d === undefined ? null : new Date(d as string).getTime());
const ts = (n: number | null | undefined): Date | null => (n === null || n === undefined ? null : new Date(n));

export interface RunRow {
  id: string;
  event_id: string;
  event_name: string;
  venue_capacity: number;
  host_email: string;
  reminder_gap_min: string | number;
  rsvp_window_min: string | number;
  mode: 'real' | 'sandbox';
  state: 'sending_invites' | 'open' | 'closing' | 'closed';
  close_step: string | null;
  t0: Date;
  close_at: Date;
  closed_at: Date | null;
  warnings: unknown;
  source_filename: string | null;
  sandbox_speed: string | number | null;
  sandbox_origin_real: Date | null;
  sandbox_origin_virtual: Date | null;
  close_result: unknown;
  report_text: string | null;
  created_at: Date;
}

export function runInfo(r: RunRow): RunInfo {
  return {
    runId: r.id,
    eventId: r.event_id,
    eventName: r.event_name,
    capacity: Number(r.venue_capacity),
    hostEmail: r.host_email,
    t0: ms(r.t0)!,
    closeAt: ms(r.close_at)!,
    gapMs: Number(r.reminder_gap_min) * 60_000,
  };
}

export async function ledger(
  db: Db,
  e: { runId: string | null; guestId?: string | null; kind: string; reason: string; data?: unknown; virtualAt?: number | null },
) {
  await db.query('INSERT INTO ledger (run_id, guest_id, kind, reason, data, virtual_at) VALUES ($1,$2,$3,$4,$5,$6)', [
    e.runId, e.guestId ?? null, e.kind, e.reason, JSON.stringify(e.data ?? {}), ts(e.virtualAt ?? null),
  ]);
}

export async function insertRun(
  db: Db,
  r: { id: string; event: ValidEvent; mode: 'real' | 'sandbox'; t0: number; warnings: unknown; filename: string; sandboxSpeed?: number | null },
) {
  const closeAt = r.t0 + r.event.rsvpWindowMinutes * 60_000;
  const sb = r.mode === 'sandbox';
  await db.query(
    `INSERT INTO runs (id, event_id, event_name, venue_capacity, host_email, reminder_gap_min, rsvp_window_min, mode, state, t0, close_at, warnings, source_filename, sandbox_speed, sandbox_origin_real, sandbox_origin_virtual)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'sending_invites',$9,$10,$11,$12,$13,$14,$15)`,
    [
      r.id, r.event.eventId, r.event.eventName, r.event.venueCapacity, r.event.hostEmail, r.event.reminderGapMinutes, r.event.rsvpWindowMinutes,
      r.mode, ts(r.t0), ts(closeAt), JSON.stringify(r.warnings ?? []), r.filename,
      sb ? (r.sandboxSpeed ?? 30) : null, sb ? ts(r.t0) : null, sb ? ts(r.t0) : null,
    ],
  );
  return closeAt;
}

export async function insertGuests(db: Db, runId: string, guests: ValidGuest[]) {
  for (let i = 0; i < guests.length; i += 200) {
    const chunk = guests.slice(i, i + 200);
    const vals: unknown[] = [];
    const rows = chunk.map((g, j) => {
      vals.push(runId, g.guestId, g.rosterOrder, g.excelRow, g.name, g.email, g.vip);
      const b = j * 7;
      return '(' + [1, 2, 3, 4, 5, 6, 7].map((k) => '$' + (b + k)).join(',') + ')';
    });
    await db.query(`INSERT INTO guests (run_id, guest_id, roster_order, excel_row, name, email, vip) VALUES ${rows.join(',')}`, vals);
  }
}

export async function getRun(db: Db, runId: string): Promise<RunRow | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(runId)) return null;
  const rows = await db.query<RunRow>('SELECT * FROM runs WHERE id = $1', [runId]);
  return rows[0] ?? null;
}

interface GuestRow {
  guest_id: string; roster_order: number; excel_row: number; name: string; email: string; vip: boolean;
  answer: GuestState['answer']; plus_ones: number; attending_since: Date | null; answer_evidence: string | null;
  first_human_reply_at: Date | null; opted_out: boolean; opt_out_evidence: string | null; dietary: DietaryEntry[] | string;
  clarify_ask: GuestState['clarifyAsk']; clarification_failed: boolean;
  final_status: string | null; final_count: number | null; why: string | null;
  invite_used: boolean; reminders_used: number; last_reminder_at: Date | null; clarify_used: boolean;
}

export type LoadedGuest = GuestState & { excelRow: number; finalStatus: string | null; finalCount: number | null; why: string | null };

/** Guests as core GuestState, with send counters derived from the outbound table. */
export async function loadGuests(db: Db, runId: string): Promise<LoadedGuest[]> {
  const rows = await db.query<GuestRow>(
    `SELECT g.*,
       EXISTS (SELECT 1 FROM outbound o WHERE o.run_id = g.run_id AND o.target = g.guest_id AND o.kind = 'invite') AS invite_used,
       COALESCE((SELECT max(seq) FROM outbound o WHERE o.run_id = g.run_id AND o.target = g.guest_id AND o.kind = 'reminder'), 0)::int AS reminders_used,
       (SELECT max(COALESCE(o.virtual_at, o.created_at)) FROM outbound o WHERE o.run_id = g.run_id AND o.target = g.guest_id AND o.kind = 'reminder') AS last_reminder_at,
       EXISTS (SELECT 1 FROM outbound o WHERE o.run_id = g.run_id AND o.target = g.guest_id AND o.kind = 'clarify') AS clarify_used
     FROM guests g WHERE g.run_id = $1 ORDER BY g.roster_order`,
    [runId],
  );
  return rows.map((r) => ({
    guestId: r.guest_id,
    rosterOrder: r.roster_order,
    excelRow: r.excel_row,
    name: r.name,
    email: r.email,
    vip: r.vip,
    answer: r.answer,
    plusOnes: r.plus_ones,
    attendingSince: ms(r.attending_since),
    answerEvidence: r.answer_evidence,
    firstHumanReplyAt: ms(r.first_human_reply_at),
    optedOut: r.opted_out,
    optOutEvidence: r.opt_out_evidence,
    dietary: typeof r.dietary === 'string' ? JSON.parse(r.dietary) : r.dietary,
    clarifyAsk: r.clarify_ask,
    clarificationFailed: r.clarification_failed,
    sends: { invite: r.invite_used, reminders: Number(r.reminders_used), lastReminderAt: ms(r.last_reminder_at), clarify: r.clarify_used },
    finalStatus: r.final_status,
    finalCount: r.final_count,
    why: r.why,
  }));
}

export async function saveGuestState(db: Db, runId: string, g: GuestState) {
  await db.query(
    `UPDATE guests SET answer=$3, plus_ones=$4, attending_since=$5, answer_evidence=$6, first_human_reply_at=$7,
       opted_out=$8, opt_out_evidence=$9, dietary=$10, clarify_ask=$11, clarification_failed=$12
     WHERE run_id=$1 AND guest_id=$2`,
    [runId, g.guestId, g.answer, g.plusOnes, ts(g.attendingSince), g.answerEvidence, ts(g.firstHumanReplyAt), g.optedOut, g.optOutEvidence, JSON.stringify(g.dietary), g.clarifyAsk, g.clarificationFailed],
  );
}

export async function insertRejection(db: Db, r: { eventId: string | null; hostEmail: string | null; filename: string; errors: unknown; warnings: unknown; emailStatus: string }) {
  const rows = await db.query<{ id: string }>(
    'INSERT INTO rejections (event_id, host_email, filename, errors, warnings, email_status) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
    [r.eventId, r.hostEmail, r.filename, JSON.stringify(r.errors), JSON.stringify(r.warnings), r.emailStatus],
  );
  return rows[0].id;
}
