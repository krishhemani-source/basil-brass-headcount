import { describe, expect, it } from 'vitest';
import { planClose } from '@/lib/core/close';
import { parseReport } from '@/lib/core/report';
import { MINUTE } from '@/lib/core/time';
import { guests, run, simulate, T0 } from './helpers';

describe('planClose', () => {
  // capacity 3, 4 guests, G004 is a VIP who never replies (the M5 live scenario)
  const r = run({ capacity: 3 });
  const { guests: gs } = simulate(r, guests(4, [4]), [
    { at: T0 + 2 * MINUTE, guestId: 'G001', parse: 'Yes, coming with my wife. She is vegetarian.' },
    { at: T0 + 3 * MINUTE, guestId: 'G002', parse: 'Yes, +1, both of us are jain' },
    { at: T0 + 4 * MINUTE, guestId: 'G003', parse: "Yes I'll be there, just me. I'm vegan." },
  ]);
  const res = planClose(r, gs, 'https://x.app/runs/run-1/audit');

  it('allocates and waitlists correctly', () => {
    expect(res.finals).toEqual([
      { guestId: 'G001', status: 'ATTENDING', count: 2 },
      { guestId: 'G002', status: 'WAITLISTED', count: 0 },
      { guestId: 'G003', status: 'ATTENDING', count: 1 },
      { guestId: 'G004', status: 'NO_REPLY', count: 0 },
    ]);
  });
  it('sends in order: escalation, waitlist, report', () => {
    expect(res.sends.map((s) => `${s.kind}:${s.target}`)).toEqual(['escalation:G004', 'waitlist:G002', 'report:HOST']);
  });
  it('report counts dietary for seated people only', () => {
    const p = parseReport(res.reportText);
    expect(p.total).toBe(3);
    expect(p.dietary).toEqual({ vegetarian: 1, vegan: 1 }); // G002's jain party is waitlisted
  });
  it('why-lines are receipts', () => {
    expect(res.why.G002).toMatch(/^WAITLISTED: replied \d\d:\d\d \(#2 in order\), party of 2, 1 seat left\. Evidence: '/);
    expect(res.why.G004).toContain('VIP');
  });
  it('opted-out waitlisted guest gets no waitlist email (D-48)', () => {
    const r2 = run({ capacity: 1 });
    const { guests: g2 } = simulate(r2, guests(2), [
      { at: T0 + MINUTE, guestId: 'G001', parse: 'Yes' },
      { at: T0 + 2 * MINUTE, guestId: 'G002', parse: "I'll be there but stop emailing me" },
    ]);
    const c = planClose(r2, g2, 'L');
    expect(c.finals[1].status).toBe('WAITLISTED');
    expect(c.sends.map((s) => s.kind)).toEqual(['report']);
    expect(c.suppressed).toHaveLength(1);
  });
  it('unclear without clarification answer → DECLINED; silent non-VIP → NO_REPLY, no escalation', () => {
    const r3 = run();
    const { guests: g3 } = simulate(r3, guests(2), [{ at: T0 + MINUTE, guestId: 'G001', parse: 'maybe' }]);
    const c = planClose(r3, g3, 'L');
    expect(c.finals.map((f) => f.status)).toEqual(['DECLINED', 'NO_REPLY']);
    expect(c.sends.map((s) => s.kind)).toEqual(['report']);
  });
});
