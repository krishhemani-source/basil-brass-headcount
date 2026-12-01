import { dietaryCountsForParty } from './dietary';
import { DIETARY_VOCAB, type DietaryLabel, type FinalStatus, type GuestState } from './types';

export interface FinalLine {
  guestId: string;
  status: FinalStatus;
  count: number;
}

/** D-73/D-88: per-person counts for seated people only. */
export function dietaryTotals(guests: GuestState[], finals: FinalLine[]): Map<DietaryLabel, number> {
  const seated = new Set(finals.filter((f) => f.status === 'ATTENDING').map((f) => f.guestId));
  const totals = new Map<DietaryLabel, number>();
  for (const g of guests) {
    if (!seated.has(g.guestId)) continue;
    for (const [l, n] of dietaryCountsForParty(g.dietary, g.plusOnes)) totals.set(l, (totals.get(l) ?? 0) + n);
  }
  return totals;
}

/**
 * D-87: the exact final report body. Lines joined with "\n", no trailing spaces,
 * no trailing newline. Guests must be passed in roster order.
 */
export function formatReport(finals: FinalLine[], dietary: Map<DietaryLabel, number>, auditUrl: string): string {
  const lines = finals.map((f) => `${f.guestId} | ${f.status} | ${f.status === 'ATTENDING' ? f.count : 0}`);
  const total = finals.reduce((s, f) => s + (f.status === 'ATTENDING' ? f.count : 0), 0);
  lines.push('', `TOTAL HEADCOUNT: ${total}`);
  const diet = DIETARY_VOCAB.filter((l) => (dietary.get(l) ?? 0) > 0);
  if (diet.length === 0) lines.push('DIETARY: none');
  else {
    lines.push('DIETARY:');
    for (const l of diet) lines.push(`${l}: ${dietary.get(l)}`);
  }
  lines.push(auditUrl);
  return lines.join('\n');
}

/** Parses a report back (used by tests to prove it is machine-readable). */
export function parseReport(text: string) {
  const lines = text.split('\n');
  const guests: FinalLine[] = [];
  let i = 0;
  for (; i < lines.length && lines[i] !== ''; i++) {
    const m = /^(\S+) \| (ATTENDING|DECLINED|WAITLISTED|NO_REPLY) \| (\d+)$/.exec(lines[i]);
    if (!m) throw new Error(`bad guest line: ${lines[i]}`);
    guests.push({ guestId: m[1], status: m[2] as FinalStatus, count: Number(m[3]) });
  }
  const total = Number(/^TOTAL HEADCOUNT: (\d+)$/.exec(lines[i + 1])?.[1]);
  const dietary: Record<string, number> = {};
  let j = i + 2;
  if (lines[j] !== 'DIETARY: none') {
    if (lines[j] !== 'DIETARY:') throw new Error('missing DIETARY');
    for (j = j + 1; j < lines.length - 1; j++) {
      const m = /^([a-z -]+): (\d+)$/.exec(lines[j]);
      if (!m) throw new Error(`bad dietary line: ${lines[j]}`);
      dietary[m[1]] = Number(m[2]);
    }
  } else j++;
  return { guests, total, dietary, link: lines[lines.length - 1] };
}
