import { describe, expect, it } from 'vitest';
import { nextActions } from '@/lib/core/scheduler';
import { MINUTE } from '@/lib/core/time';
import { cp, guests, run, simulate, T0 } from './helpers';

const kinds = (sends: { kind: string; guestId: string }[], id: string) => sends.filter((s) => s.guestId === id).map((s) => s.kind);

describe('timeline (gap 15, window 45)', () => {
  it('silent guest: invite at T0, reminders at +15 and +30, nothing after', () => {
    const { sends } = simulate(run(), guests(1), []);
    expect(sends.map((s) => [s.kind, (s.at - T0) / MINUTE])).toEqual([['invite', 0], ['reminder', 15], ['reminder', 30]]);
  });
  it('max 2 reminders even with a long window', () => {
    const { sends } = simulate(run({}, 5, 120), guests(1), []);
    expect(sends.filter((s) => s.kind === 'reminder')).toHaveLength(2);
  });
  it('reminder at exactly close is not sent (gap 15, window 30)', () => {
    const { sends } = simulate(run({}, 15, 30), guests(1), []);
    expect(kinds(sends, 'G001')).toEqual(['invite', 'reminder']);
  });
  it('gap >= window → no reminders', () => {
    const { sends } = simulate(run({}, 45, 45), guests(1), []);
    expect(kinds(sends, 'G001')).toEqual(['invite']);
  });
  it('a reply (even unparsed-unclear) stops reminders', () => {
    const { sends } = simulate(run(), guests(1), [{ at: T0 + 10 * MINUTE, guestId: 'G001', parse: cp({}) }]);
    expect(kinds(sends, 'G001')).toEqual(['invite']);
  });
  it('double ticks never double-send', () => {
    const a = simulate(run(), guests(3), [], { doubleTicks: true });
    const b = simulate(run(), guests(3), []);
    expect(a.sends).toEqual(b.sends);
  });
  it('clock down for 40 minutes: only one reminder at a time (D-33)', () => {
    const r = run();
    const g = guests(1).map((x) => ({ ...x, sends: { ...x.sends, invite: true } }));
    const at = T0 + 40 * MINUTE;
    const first = nextActions(r, g, at);
    expect(first).toEqual([expect.objectContaining({ kind: 'reminder', seq: 1 })]);
    const after = [{ ...g[0], sends: { ...g[0].sends, reminders: 1, lastReminderAt: at } }];
    expect(nextActions(r, after, at + MINUTE)).toEqual([]); // too soon after reminder 1
  });
  it('nothing is sent to guests at or after close', () => {
    expect(nextActions(run(), guests(5), T0 + 45 * MINUTE)).toEqual([]);
  });
});

describe('clarification (D-35..D-37)', () => {
  it('unclear reply → exactly one clarification', () => {
    const { sends, guests: gs } = simulate(run(), guests(1), [
      { at: T0 + 5 * MINUTE, guestId: 'G001', parse: 'maybe, let me check' },
      { at: T0 + 20 * MINUTE, guestId: 'G001', parse: 'still not sure tbh' },
    ]);
    expect(kinds(sends, 'G001')).toEqual(['invite', 'clarify']);
    expect(gs[0].clarificationFailed).toBe(true);
  });
  it('"bringing family" asks for party size; "3 of us" resolves to party of 3', () => {
    const { sends, guests: gs } = simulate(run(), guests(1), [
      { at: T0 + 5 * MINUTE, guestId: 'G001', parse: 'Yes! Bringing family' },
      { at: T0 + 12 * MINUTE, guestId: 'G001', parse: '3 of us' },
    ]);
    expect(kinds(sends, 'G001')).toEqual(['invite', 'clarify']);
    expect(gs[0]).toMatchObject({ answer: 'attending', plusOnes: 2 });
  });
  it('no clarification for an unclear reply after a clear one (D-38)', () => {
    const { sends, guests: gs } = simulate(run(), guests(1), [
      { at: T0 + 5 * MINUTE, guestId: 'G001', parse: 'Yes, coming with my wife' },
      { at: T0 + 10 * MINUTE, guestId: 'G001', parse: 'hmm maybe' },
    ]);
    expect(kinds(sends, 'G001')).toEqual(['invite']);
    expect(gs[0]).toMatchObject({ answer: 'attending', plusOnes: 1 });
  });
});

describe('never email declined / opted-out guests', () => {
  it('declined guest gets nothing after declining', () => {
    const { sends } = simulate(run(), guests(1), [{ at: T0 + 2 * MINUTE, guestId: 'G001', parse: "Sorry, can't make it" }]);
    expect(kinds(sends, 'G001')).toEqual(['invite']);
  });
  it('"stop emailing me" alone → declined, no further emails', () => {
    const { sends, guests: gs } = simulate(run(), guests(1), [{ at: T0 + 2 * MINUTE, guestId: 'G001', parse: 'Please stop emailing me' }]);
    expect(kinds(sends, 'G001')).toEqual(['invite']);
    expect(gs[0]).toMatchObject({ answer: 'declined', optedOut: true });
  });
  it('"coming but stop emailing" → attending, no more emails', () => {
    const { sends, guests: gs } = simulate(run(), guests(1), [{ at: T0 + 2 * MINUTE, guestId: 'G001', parse: "I'll be there, but stop emailing me" }]);
    expect(kinds(sends, 'G001')).toEqual(['invite']);
    expect(gs[0]).toMatchObject({ answer: 'attending', optedOut: true });
  });
  it('opt-out with vague company → declined, no clarification (D-47)', () => {
    const { sends, guests: gs } = simulate(run(), guests(1), [{ at: T0 + 2 * MINUTE, guestId: 'G001', parse: 'Yes, bringing family. Unsubscribe me please' }]);
    expect(kinds(sends, 'G001')).toEqual(['invite']);
    expect(gs[0].answer).toBe('declined');
  });
  it('out-of-office is not a reply (handled before applyReply), reminders continue', () => {
    const { sends } = simulate(run(), guests(1), []); // OOO never reaches applyReply
    expect(kinds(sends, 'G001')).toEqual(['invite', 'reminder', 'reminder']);
  });
});

describe('opt-out guard (defence in depth)', () => {
  it('even a hand-built opted-out guest in an "askable" state gets nothing', () => {
    const r = run();
    const base = guests(3);
    const g = [
      { ...base[0], optedOut: true }, // not even invited yet
      { ...base[1], optedOut: true, sends: { ...base[1].sends, invite: true } }, // silent
      { ...base[2], optedOut: true, answer: 'unclear' as const, clarifyAsk: 'attendance' as const, firstHumanReplyAt: T0, sends: { ...base[2].sends, invite: true } },
    ];
    for (let m = 0; m < 45; m++) expect(nextActions(r, g, T0 + m * MINUTE)).toEqual([]);
  });
});
