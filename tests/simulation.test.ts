import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { planClose } from '@/lib/core/close';
import { checkParse } from '@/lib/core/evidence';
import { applyReply } from '@/lib/core/guestState';
import { markSent, nextActions } from '@/lib/core/scheduler';
import { MINUTE } from '@/lib/core/time';
import type { GuestState, RawParse } from '@/lib/core/types';
import { guests, run, T0 } from './helpers';

// Random replies of every kind, played through the real tick loop with random
// duplicate ticks. Then we check the brief's safety rules hold for EVERY run.
const TEXT = 'yes no maybe stop emailing me +2 vegan';
const rawArb: fc.Arbitrary<RawParse> = fc.record({
  intent: fc.constantFrom('attending', 'declined', 'unclear', 'no_rsvp_content'),
  attendance_evidence: fc.constantFrom('yes', 'no', 'maybe', 'not in text', null),
  plus_ones: fc.oneof(fc.constant(null), fc.integer({ min: -1, max: 12 })),
  plus_ones_evidence: fc.constantFrom('+2', null, 'hallucinated'),
  dietary: fc.array(fc.record({ person: fc.constantFrom('guest', 'plus_one'), label: fc.constantFrom('vegan', 'pescatarian'), evidence: fc.constantFrom('vegan', 'nope') }), { maxLength: 3 }),
  opt_out: fc.boolean(),
  opt_out_evidence: fc.constantFrom('stop emailing me', 'fake', null),
  confidence: fc.double({ min: 0, max: 1, noNaN: true }),
}) as fc.Arbitrary<RawParse>;

const scenario = fc.record({
  n: fc.integer({ min: 1, max: 12 }),
  capacity: fc.integer({ min: 1, max: 20 }),
  gap: fc.integer({ min: 1, max: 20 }),
  window: fc.integer({ min: 2, max: 60 }),
  vips: fc.array(fc.integer({ min: 1, max: 12 }), { maxLength: 4 }),
  replies: fc.array(fc.record({ g: fc.integer({ min: 1, max: 12 }), minute: fc.integer({ min: 0, max: 70 }), raw: rawArb }), { maxLength: 30 }),
  dupTicks: fc.array(fc.boolean(), { minLength: 80, maxLength: 80 }),
});

describe('RANDOMISED end-to-end invariants', () => {
  it('holds for thousands of random events', () => {
    fc.assert(
      fc.property(scenario, (s) => {
        const r = run({ capacity: s.capacity }, s.gap, s.window);
        let gs: GuestState[] = guests(s.n, s.vips);
        const sends: { at: number; kind: string; id: string; seq: number }[] = [];
        const optOutAt = new Map<string, number>();
        const declinedSpans: { id: string; from: number; to: number }[] = [];
        const replies = s.replies.filter((x) => x.g <= s.n).map((x) => ({ ...x, at: T0 + x.minute * MINUTE + 1 })).sort((a, b) => a.at - b.at);
        let ri = 0;
        for (let m = 0; m <= s.window + 2; m++) {
          const now = T0 + m * MINUTE;
          while (ri < replies.length && replies[ri].at <= now) {
            const rep = replies[ri++];
            if (rep.at >= r.closeAt) continue;
            const id = `G${String(rep.g).padStart(3, '0')}`;
            gs = gs.map((g) => {
              if (g.guestId !== id) return g;
              const next = applyReply(g, checkParse(rep.raw, TEXT).parse, rep.at).guest;
              if (next.optedOut && !optOutAt.has(id)) optOutAt.set(id, rep.at);
              return next;
            });
          }
          for (let t = 0; t < (s.dupTicks[m] ? 2 : 1); t++) {
            for (const a of nextActions(r, gs, now)) {
              sends.push({ at: now, kind: a.kind, id: a.target, seq: a.seq });
              gs = gs.map((g) => (g.guestId === a.target ? markSent(g, a, now) : g));
            }
          }
          for (const g of gs) if (g.answer === 'declined') declinedSpans.push({ id: g.guestId, from: now, to: now });
        }
        const per = (id: string, k: string) => sends.filter((x) => x.id === id && x.kind === k);
        for (const g of gs) {
          expect(per(g.guestId, 'invite')).toHaveLength(1);
          expect(per(g.guestId, 'reminder').length).toBeLessThanOrEqual(2);
          expect(per(g.guestId, 'clarify').length).toBeLessThanOrEqual(1);
          // no email after opt-out
          const oo = optOutAt.get(g.guestId);
          if (oo !== undefined) expect(sends.filter((x) => x.id === g.guestId && x.at > oo)).toEqual([]);
        }
        // nothing to guests at/after close; reminders only before close
        expect(sends.filter((x) => x.at >= r.closeAt)).toEqual([]);
        // no email to a guest in a tick where they were declined going in
        const keyset = new Set(sends.map((x) => `${x.id}@${x.at}`));
        // (declined state at end of tick m means no send at m+1)
        for (const d of declinedSpans) {
          const nextTick = d.from + MINUTE;
          const stillDeclined = declinedSpans.some((x) => x.id === d.id && x.from === nextTick);
          if (stillDeclined) expect(keyset.has(`${d.id}@${nextTick}`)).toBe(false);
        }

        // close
        const c = planClose(r, gs, 'L');
        const seated = c.finals.filter((f) => f.status === 'ATTENDING').reduce((t, f) => t + f.count, 0);
        expect(seated).toBeLessThanOrEqual(s.capacity);
        expect(c.finals.map((f) => f.guestId)).toEqual(gs.map((g) => g.guestId));
        for (const sendC of c.sends.filter((x) => x.kind === 'waitlist')) expect(gs.find((g) => g.guestId === sendC.target)!.optedOut).toBe(false);
        for (const e of c.sends.filter((x) => x.kind === 'escalation')) {
          const g = gs.find((x) => x.guestId === e.target)!;
          expect(g.vip && c.finals.find((f) => f.guestId === g.guestId)!.status === 'NO_REPLY').toBe(true);
        }
        expect(c.sends[c.sends.length - 1].kind).toBe('report');
      }),
      { numRuns: 1500 },
    );
  });
});
