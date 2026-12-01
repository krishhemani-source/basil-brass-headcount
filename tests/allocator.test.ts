import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { allocate, type Candidate } from '@/lib/core/allocator';

const c = (guestId: string, partySize: number, attendingSince: number, vip = false, rosterOrder = 0): Candidate => ({ guestId, partySize, attendingSince, vip, rosterOrder });

describe('allocate', () => {
  it('VIPs first, even if they replied later', () => {
    const a = allocate([c('A', 1, 1), c('B', 1, 2), c('V', 1, 3, true)], 2);
    expect(a.seated).toEqual(['V', 'A']);
    expect(a.waitlisted).toEqual(['B']);
  });
  it('never splits a party; a later smaller party takes the last seat', () => {
    const a = allocate([c('A', 2, 1), c('B', 3, 2), c('C', 1, 3)], 3);
    expect(a.seated).toEqual(['A', 'C']);
    expect(a.waitlisted).toEqual(['B']);
    expect(a.used).toBe(3);
  });
  it('VIPs can be waitlisted when VIPs alone overflow', () => {
    const a = allocate([c('V1', 2, 1, true), c('V2', 2, 2, true), c('N', 1, 0)], 3);
    expect(a.seated).toEqual(['V1', 'N']);
    expect(a.waitlisted).toEqual(['V2']);
  });
  it('a party bigger than the venue is waitlisted', () => {
    expect(allocate([c('A', 5, 1)], 4).waitlisted).toEqual(['A']);
  });
  it('ties broken by roster order (D-83)', () => {
    expect(allocate([c('B', 1, 5, false, 1), c('A', 1, 5, false, 0)], 1).seated).toEqual(['A']);
  });
  it('records seats left and position for receipts', () => {
    const a = allocate([c('A', 2, 1), c('B', 3, 2)], 4);
    expect(a.steps[1]).toMatchObject({ guestId: 'B', position: 2, seatsLeftBefore: 2, decision: 'WAITLISTED' });
  });

  it('RANDOMISED: capacity never exceeded, nobody split, nobody lost, VIP priority holds', () => {
    const cand = fc.record({ partySize: fc.integer({ min: 1, max: 11 }), attendingSince: fc.integer({ min: 0, max: 1e6 }), vip: fc.boolean() });
    fc.assert(
      fc.property(fc.array(cand, { maxLength: 150 }), fc.integer({ min: 0, max: 200 }), (raw, capacity) => {
        const cands = raw.map((r, i) => ({ ...r, guestId: `G${i}`, rosterOrder: i }));
        const a = allocate(cands, capacity);
        const size = new Map(cands.map((x) => [x.guestId, x.partySize]));
        const used = a.seated.reduce((s, id) => s + size.get(id)!, 0);
        expect(used).toBeLessThanOrEqual(capacity);
        expect(used).toBe(a.used);
        expect(a.seated.length + a.waitlisted.length).toBe(cands.length);
        expect(new Set([...a.seated, ...a.waitlisted]).size).toBe(cands.length);
        // greedy property: every waitlisted party really didn't fit at its turn
        for (const s of a.steps) if (s.decision === 'WAITLISTED') expect(s.partySize).toBeGreaterThan(s.seatsLeftBefore);
        // VIP priority: no non-VIP is seated while a VIP that would have fit at that point is waitlisted
        const vipSteps = a.steps.filter((s) => s.vip);
        const firstNonVip = a.steps.findIndex((s) => !s.vip);
        if (firstNonVip >= 0) expect(vipSteps.every((s) => s.position <= firstNonVip)).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });
});
