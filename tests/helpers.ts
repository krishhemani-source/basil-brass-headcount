import { checkParse } from '@/lib/core/evidence';
import { applyReply, newGuest } from '@/lib/core/guestState';
import { ruleParse } from '@/lib/core/ruleParser';
import { markSent, nextActions } from '@/lib/core/scheduler';
import { MINUTE } from '@/lib/core/time';
import type { CheckedParse, GuestState, RunInfo } from '@/lib/core/types';

export const T0 = Date.UTC(2026, 10, 29, 9, 0, 0); // 14:30 IST

export function run(over: Partial<RunInfo> = {}, gapMin = 15, windowMin = 45): RunInfo {
  return { runId: 'run-1', eventId: 'EV-01', eventName: 'Dinner', capacity: 60, hostEmail: 'host@example.com', t0: T0, closeAt: T0 + windowMin * MINUTE, gapMs: gapMin * MINUTE, ...over };
}

export function guests(n: number, vip: number[] = []): GuestState[] {
  return Array.from({ length: n }, (_, i) =>
    newGuest({ guestId: `G${String(i + 1).padStart(3, '0')}`, rosterOrder: i, name: `Guest ${i + 1}`, email: `g${i + 1}@example.com`, vip: vip.includes(i + 1) }),
  );
}

/** Parse a reply text the way production does when Gemini is down. */
export function parseText(text: string, g?: GuestState): CheckedParse {
  return checkParse(ruleParse(text, g?.clarifyAsk ?? null), text).parse;
}

export function cp(p: Partial<CheckedParse>): CheckedParse {
  return { intent: 'attending', attendanceEvidence: 'yes', plusOnes: 0, plusOnesEvidence: null, dietary: [], optOut: false, optOutEvidence: null, confidence: 0.9, ...p };
}

export interface SimReply { at: number; guestId: string; parse: CheckedParse | string }
export interface SimSend { at: number; kind: string; guestId: string; seq: number }

/**
 * Plays an event minute by minute (optionally with duplicate ticks), like the real tick loop.
 * Returns guests at close and every send made.
 */
export function simulate(r: RunInfo, gs: GuestState[], replies: SimReply[], opts: { doubleTicks?: boolean; tickMs?: number } = {}) {
  let state = gs.map((g) => ({ ...g }));
  const sends: SimSend[] = [];
  const pending = [...replies].sort((a, b) => a.at - b.at);
  const tick = (now: number) => {
    while (pending.length && pending[0].at <= now) {
      const rep = pending.shift()!;
      if (rep.at >= r.closeAt) continue; // D-60
      state = state.map((g) => (g.guestId === rep.guestId ? applyReply(g, typeof rep.parse === 'string' ? parseText(rep.parse, g) : rep.parse, rep.at).guest : g));
    }
    for (const a of nextActions(r, state, now)) {
      sends.push({ at: now, kind: a.kind, guestId: a.target, seq: a.seq });
      state = state.map((g) => (g.guestId === a.target ? markSent(g, a, now) : g));
    }
  };
  const step = opts.tickMs ?? MINUTE;
  for (let now = r.t0; now <= r.closeAt + MINUTE; now += step) {
    tick(now);
    if (opts.doubleTicks) tick(now);
  }
  return { guests: state, sends };
}
