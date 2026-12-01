import { allocate, type Allocation } from './allocator';
import { dietaryTotals, formatReport, type FinalLine } from './report';
import { istTime } from './time';
import type { GuestState, PlannedSend, RunInfo } from './types';

export interface CloseResult {
  finals: FinalLine[]; // roster order
  why: Record<string, string>; // guestId → one-line receipt
  allocation: Allocation;
  sends: PlannedSend[]; // in the required order: escalations, waitlist, report
  suppressed: PlannedSend[]; // waitlist emails not sent because of opt-out (D-48)
  reportText: string;
}

/**
 * Everything that happens at close, as one pure function (D-80..D-88).
 * Call only after every reply received before close has been applied.
 */
export function planClose(run: RunInfo, guestsInput: GuestState[], auditUrl: string): CloseResult {
  const guests = [...guestsInput].sort((a, b) => a.rosterOrder - b.rosterOrder);
  const attending = guests.filter((g) => g.answer === 'attending' && g.attendingSince !== null);
  const allocation = allocate(
    attending.map((g) => ({ guestId: g.guestId, vip: g.vip, partySize: 1 + g.plusOnes, attendingSince: g.attendingSince!, rosterOrder: g.rosterOrder })),
    run.capacity,
  );
  const seated = new Set(allocation.seated);
  const stepOf = new Map(allocation.steps.map((s) => [s.guestId, s]));

  const finals: FinalLine[] = [];
  const why: Record<string, string> = {};
  for (const g of guests) {
    const ev = g.answerEvidence ? ` Evidence: '${g.answerEvidence}'` : '';
    if (g.answer === 'attending' && g.attendingSince !== null) {
      const s = stepOf.get(g.guestId)!;
      const head = `replied ${istTime(g.attendingSince)} (#${s.position} in order${g.vip ? ', VIP' : ''}), party of ${s.partySize}, ${s.seatsLeftBefore} seat${s.seatsLeftBefore === 1 ? '' : 's'} left.`;
      if (seated.has(g.guestId)) {
        finals.push({ guestId: g.guestId, status: 'ATTENDING', count: 1 + g.plusOnes });
        why[g.guestId] = `ATTENDING: ${head}${ev}`;
      } else {
        finals.push({ guestId: g.guestId, status: 'WAITLISTED', count: 0 });
        why[g.guestId] = `WAITLISTED: ${head}${ev}`;
      }
    } else if (g.answer === 'declined') {
      finals.push({ guestId: g.guestId, status: 'DECLINED', count: 0 });
      why[g.guestId] = g.optedOut && !g.answerEvidence ? `DECLINED: opted out without a clear yes. Evidence: '${g.optOutEvidence}'` : `DECLINED: said no.${ev}`;
    } else if (g.answer === 'unclear') {
      finals.push({ guestId: g.guestId, status: 'DECLINED', count: 0 });
      why[g.guestId] = g.clarificationFailed
        ? 'DECLINED: still unclear after the one clarification.'
        : g.sends.clarify
          ? 'DECLINED: no answer to the clarification by close.'
          : 'DECLINED: reply was unclear and there was no time to clarify before close.';
    } else {
      finals.push({ guestId: g.guestId, status: 'NO_REPLY', count: 0 });
      why[g.guestId] = `NO_REPLY: no reply by close${g.vip ? ' (VIP, escalated to host)' : ''}.`;
    }
  }

  const sends: PlannedSend[] = [];
  const suppressed: PlannedSend[] = [];
  for (const g of guests) {
    const f = finals.find((x) => x.guestId === g.guestId)!;
    if (g.vip && f.status === 'NO_REPLY') sends.push({ kind: 'escalation', target: g.guestId, seq: 1, reason: 'VIP with no reply' });
  }
  for (const g of guests) {
    const f = finals.find((x) => x.guestId === g.guestId)!;
    if (f.status !== 'WAITLISTED') continue;
    const s: PlannedSend = { kind: 'waitlist', target: g.guestId, seq: 1, reason: 'party did not fit' };
    (g.optedOut ? suppressed : sends).push(g.optedOut ? { ...s, reason: 'waitlisted but opted out: email suppressed' } : s);
  }
  const reportText = formatReport(finals, dietaryTotals(guests, finals), auditUrl);
  sends.push({ kind: 'report', target: 'HOST', seq: 1, reason: 'final headcount' });
  return { finals, why, allocation, sends, suppressed, reportText };
}
