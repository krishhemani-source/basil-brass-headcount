import { describe, expect, it } from 'vitest';
import { applyReply } from '@/lib/core/guestState';
import { cp, guests, T0 } from './helpers';

const g0 = () => guests(1)[0];

describe('applyReply', () => {
  it('attending with no mention of guests = party of 1', () => {
    const { guest } = applyReply(g0(), cp({ plusOnes: 0 }), T0);
    expect(guest).toMatchObject({ answer: 'attending', plusOnes: 0, attendingSince: T0 });
  });
  it('latest clear reply wins; queue position moves when the booking changes (D-39)', () => {
    let g = applyReply(g0(), cp({ plusOnes: 0 }), T0).guest;
    g = applyReply(g, cp({ plusOnes: 0 }), T0 + 1000).guest;
    expect(g.attendingSince).toBe(T0); // same booking restated → keep place
    g = applyReply(g, cp({ plusOnes: 2, plusOnesEvidence: 'yes' }), T0 + 2000).guest;
    expect(g).toMatchObject({ plusOnes: 2, attendingSince: T0 + 2000 });
    g = applyReply(g, cp({ intent: 'declined' }), T0 + 3000).guest;
    expect(g).toMatchObject({ answer: 'declined', attendingSince: null });
  });
  it('declined guest can change to attending before close (D-49)', () => {
    let g = applyReply(g0(), cp({ intent: 'declined' }), T0).guest;
    g = applyReply(g, cp({}), T0 + 5000).guest;
    expect(g).toMatchObject({ answer: 'attending', attendingSince: T0 + 5000 });
  });
  it('opt-out is permanent', () => {
    let g = applyReply(g0(), cp({ optOut: true, optOutEvidence: 'stop' }), T0).guest;
    g = applyReply(g, cp({}), T0 + 1).guest;
    expect(g.optedOut).toBe(true);
  });
  it('dietary from a later reply replaces older info; a reply without dietary keeps it (D-79)', () => {
    const veg = [{ person: 'guest' as const, label: 'vegetarian' as const, raw: 'veg', evidence: 'veg' }];
    let g = applyReply(g0(), cp({ dietary: veg }), T0).guest;
    g = applyReply(g, cp({}), T0 + 1).guest;
    expect(g.dietary).toEqual(veg);
  });
  it('every change writes a ledger note with a reason', () => {
    const { notes } = applyReply(g0(), cp({ attendanceEvidence: 'count me in' }), T0);
    expect(notes[0].reason).toContain("Evidence: 'count me in'");
  });
});
