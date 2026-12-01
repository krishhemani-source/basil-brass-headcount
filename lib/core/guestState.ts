import type { CheckedParse, GuestState, LedgerNote } from './types';

export function newGuest(g: { guestId: string; rosterOrder: number; name: string; email: string; vip: boolean }): GuestState {
  return {
    ...g,
    answer: 'none',
    plusOnes: 0,
    attendingSince: null,
    answerEvidence: null,
    firstHumanReplyAt: null,
    optedOut: false,
    optOutEvidence: null,
    dietary: [],
    clarifyAsk: null,
    clarificationFailed: false,
    sends: { invite: false, reminders: 0, lastReminderAt: null, clarify: false },
  };
}

type Clear =
  | { kind: 'attending'; plusOnes: number; evidence: string | null }
  | { kind: 'declined'; evidence: string | null }
  | { kind: 'unclear'; ask: 'attendance' | 'party_size'; why: string };

/** Decide what a checked parse means, given what we last asked this guest. */
export function interpret(p: CheckedParse, g: GuestState): Clear {
  if (p.intent === 'declined') return { kind: 'declined', evidence: p.attendanceEvidence };
  if (p.intent === 'attending') {
    if (p.plusOnes === null) {
      // Attending, but company is vague ("bringing family") or not provable.
      const vague = p.plusOnesEvidence === null;
      return { kind: 'unclear', ask: 'party_size', why: vague ? 'attending but party size unknown' : 'party size unknown' };
    }
    return { kind: 'attending', plusOnes: p.plusOnes, evidence: p.attendanceEvidence };
  }
  // We asked "how many?" and they answered with just a provable number (D-36a).
  if (g.clarifyAsk === 'party_size' && g.sends.clarify && p.plusOnes !== null && p.plusOnesEvidence !== null) {
    return { kind: 'attending', plusOnes: p.plusOnes, evidence: p.plusOnesEvidence };
  }
  if (p.intent === 'unclear') return { kind: 'unclear', ask: g.clarifyAsk ?? 'attendance', why: 'reply is unclear' };
  return { kind: 'unclear', ask: g.clarifyAsk ?? 'attendance', why: 'reply has no RSVP answer' };
}

/**
 * Apply one human (non-automatic) reply received before close.
 * Pure: returns a new guest and ledger notes explaining what changed.
 */
export function applyReply(g0: GuestState, p: CheckedParse, at: number): { guest: GuestState; notes: LedgerNote[] } {
  const g: GuestState = { ...g0, sends: { ...g0.sends }, dietary: [...g0.dietary] };
  const notes: LedgerNote[] = [];
  const id = g.guestId;
  if (g.firstHumanReplyAt === null) g.firstHumanReplyAt = at;

  if (p.optOut && !g.optedOut) {
    g.optedOut = true;
    g.optOutEvidence = p.optOutEvidence;
    notes.push({ kind: 'opt_out', guestId: id, reason: `asked not to be emailed again. Evidence: '${p.optOutEvidence}'` });
  }

  const c = interpret(p, g);
  const hadClear = g.answer === 'attending' || g.answer === 'declined';

  if (c.kind === 'attending') {
    const changed = g.answer !== 'attending' || g.plusOnes !== c.plusOnes;
    if (changed) g.attendingSince = at; // D-39
    g.answer = 'attending';
    g.plusOnes = c.plusOnes;
    g.answerEvidence = c.evidence;
    g.clarifyAsk = null;
    g.clarificationFailed = false;
    if (p.dietary.length > 0) g.dietary = p.dietary; // D-79: newest dietary info replaces older
    notes.push({
      kind: 'status',
      guestId: id,
      reason: changed
        ? `ATTENDING, party of ${1 + c.plusOnes}${c.evidence ? `. Evidence: '${c.evidence}'` : ''}`
        : `confirmed ATTENDING, party of ${1 + c.plusOnes} (queue position kept)`,
    });
  } else if (c.kind === 'declined') {
    g.answer = 'declined';
    g.plusOnes = 0;
    g.attendingSince = null;
    g.answerEvidence = c.evidence;
    g.clarifyAsk = null;
    notes.push({ kind: 'status', guestId: id, reason: `DECLINED${c.evidence ? `. Evidence: '${c.evidence}'` : ''}` });
  } else if (hadClear) {
    // D-38: an unclear reply never overwrites an earlier clear answer.
    notes.push({ kind: 'unclear_ignored', guestId: id, reason: `${c.why}; keeping earlier answer ${g.answer.toUpperCase()}` });
    if (p.dietary.length > 0 && g.answer === 'attending') g.dietary = p.dietary;
  } else if (g.optedOut) {
    // D-46/D-47: opted out without a clear yes → declined (we can't ask).
    g.answer = 'declined';
    g.clarifyAsk = null;
    notes.push({ kind: 'status', guestId: id, reason: `DECLINED: opted out without a clear yes (${c.why})` });
  } else {
    g.answer = 'unclear';
    if (g.sends.clarify) {
      g.clarificationFailed = true; // D-37
      notes.push({ kind: 'status', guestId: id, reason: `still unclear after clarification (${c.why}); will be DECLINED at close` });
    } else {
      g.clarifyAsk = c.ask;
      notes.push({ kind: 'status', guestId: id, reason: `UNCLEAR (${c.why}); one clarification will ask about ${c.ask === 'party_size' ? 'party size' : 'attendance'}` });
    }
  }
  return { guest: g, notes };
}
