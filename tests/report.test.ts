import { describe, expect, it } from 'vitest';
import { formatReport, parseReport, type FinalLine } from '@/lib/core/report';
import type { DietaryLabel } from '@/lib/core/types';

const finals: FinalLine[] = [
  { guestId: 'G001', status: 'ATTENDING', count: 2 },
  { guestId: 'G002', status: 'DECLINED', count: 0 },
  { guestId: 'G003', status: 'WAITLISTED', count: 0 },
  { guestId: 'G004', status: 'NO_REPLY', count: 0 },
];

describe('formatReport (exact format)', () => {
  it('matches the brief byte for byte', () => {
    const diet = new Map<DietaryLabel, number>([['jain', 3], ['vegetarian', 12]]);
    expect(formatReport(finals, diet, 'https://x.app/runs/r1/audit')).toBe(
      'G001 | ATTENDING | 2\nG002 | DECLINED | 0\nG003 | WAITLISTED | 0\nG004 | NO_REPLY | 0\n\nTOTAL HEADCOUNT: 2\nDIETARY:\nvegetarian: 12\njain: 3\nhttps://x.app/runs/r1/audit',
    );
  });
  it('no dietary → "DIETARY: none"', () => {
    const t = formatReport(finals, new Map(), 'L');
    expect(t.split('\n').slice(-3)).toEqual(['TOTAL HEADCOUNT: 2', 'DIETARY: none', 'L']);
  });
  it('non-attending lines always show 0 even if a count sneaks in', () => {
    expect(formatReport([{ guestId: 'G9', status: 'WAITLISTED', count: 4 }], new Map(), 'L')).toContain('G9 | WAITLISTED | 0');
  });
  it('round-trips through a strict parser; no trailing spaces', () => {
    const diet = new Map<DietaryLabel, number>([['nut allergy', 1], ['gluten-free', 2]]);
    const t = formatReport(finals, diet, 'L');
    expect(t.split('\n').every((l) => l === l.trimEnd())).toBe(true);
    expect(parseReport(t)).toEqual({ guests: finals, total: 2, dietary: { 'gluten-free': 2, 'nut allergy': 1 }, link: 'L' });
  });
});
