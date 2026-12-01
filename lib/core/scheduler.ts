import type { GuestState, PlannedSend, RunInfo } from './types';

export const MAX_REMINDERS = 2;

/**
 * D-32/D-33/D-35: what should be emailed to guests right now.
 * Pure and idempotent: calling it twice with the same state gives the same list,
 * and the DB unique key (run, target, kind, seq) stops any duplicate send.
 */
export function nextActions(run: RunInfo, guests: GuestState[], now: number): PlannedSend[] {
  if (now >= run.closeAt) return []; // nothing goes to guests from here; close logic takes over
  const out: PlannedSend[] = [];
  for (const g of guests) {
    if (g.optedOut) continue; // D-45: never again
    if (!g.sends.invite) {
      out.push({ kind: 'invite', target: g.guestId, seq: 1, reason: 'invite at T0' });
      continue;
    }
    if (g.answer === 'declined') continue; // D-49: not while declined

    if (g.firstHumanReplyAt === null) {
      const n = g.sends.reminders + 1;
      if (n > MAX_REMINDERS) continue;
      const dueAt = run.t0 + n * run.gapMs;
      if (dueAt >= run.closeAt || now < dueAt) continue;
      // D-33: never two reminders close together if the clock was down
      if (g.sends.lastReminderAt !== null && now - g.sends.lastReminderAt < run.gapMs / 2) continue;
      out.push({ kind: 'reminder', target: g.guestId, seq: n, reason: `no reply yet; reminder ${n} due ${new Date(dueAt).toISOString()}` });
      continue;
    }

    if (g.answer === 'unclear' && !g.sends.clarify && g.clarifyAsk && !g.clarificationFailed) {
      out.push({ kind: 'clarify', target: g.guestId, seq: 1, ask: g.clarifyAsk, reason: `reply unclear; asking about ${g.clarifyAsk}` });
    }
  }
  return out;
}

/** Record that a planned guest send has been queued (used by tests and the engine). */
export function markSent(g: GuestState, s: PlannedSend, at: number): GuestState {
  const sends = { ...g.sends };
  if (s.kind === 'invite') sends.invite = true;
  if (s.kind === 'reminder') {
    sends.reminders = Math.max(sends.reminders, s.seq);
    sends.lastReminderAt = at;
  }
  if (s.kind === 'clarify') sends.clarify = true;
  return { ...g, sends };
}

export function isClosed(run: RunInfo, now: number): boolean {
  return now >= run.closeAt;
}
