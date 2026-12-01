import { parsePlusOnes } from './ruleParser';
import { normaliseDietaryLabel } from './dietary';
import type { CheckedParse, DietaryEntry, DroppedFact, Intent, Person } from './types';

/** D-03: lower-case, straighten curly quotes, collapse whitespace, trim. */
export function normaliseForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True if the quote is non-empty and appears in the reply (D-02/D-03). */
export function quoteExists(quote: unknown, reply: string): boolean {
  if (typeof quote !== 'string') return false;
  const q = normaliseForMatch(quote);
  if (q.length === 0) return false;
  return normaliseForMatch(reply).includes(q);
}

const INTENTS: Intent[] = ['attending', 'declined', 'unclear', 'no_rsvp_content'];
export const MIN_CONFIDENCE = 0.7;
export const MAX_PLUS_ONES = 10;

/**
 * Turns untrusted parser output into a CheckedParse (D-72).
 * Never throws: anything malformed becomes "unknown".
 */
export function checkParse(raw: unknown, reply: string): { parse: CheckedParse; dropped: DroppedFact[] } {
  const dropped: DroppedFact[] = [];
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  // --- intent + attendance evidence
  let intent: Intent = INTENTS.includes(r.intent as Intent) ? (r.intent as Intent) : 'unclear';
  if (!INTENTS.includes(r.intent as Intent)) dropped.push({ field: 'intent', reason: 'not a known intent', value: r.intent });
  let attendanceEvidence: string | null = null;
  if (intent === 'attending' || intent === 'declined') {
    if (quoteExists(r.attendance_evidence, reply)) attendanceEvidence = String(r.attendance_evidence);
    else {
      dropped.push({ field: 'intent', reason: `"${intent}" had no evidence found in the reply`, value: r.attendance_evidence });
      intent = 'unclear';
    }
  }

  // --- confidence
  let confidence = typeof r.confidence === 'number' && Number.isFinite(r.confidence) ? Math.max(0, Math.min(1, r.confidence)) : 0;
  if ((intent === 'attending' || intent === 'declined') && confidence < MIN_CONFIDENCE) {
    dropped.push({ field: 'intent', reason: `confidence ${confidence} below ${MIN_CONFIDENCE}`, value: intent });
    intent = 'unclear';
  }

  // --- plus ones
  let plusOnes: number | null = null;
  let plusOnesEvidence: string | null = null;
  if (r.plus_ones !== null && r.plus_ones !== undefined) {
    const n = r.plus_ones;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > MAX_PLUS_ONES) {
      dropped.push({ field: 'plus_ones', reason: 'not a whole number 0-10', value: n });
    } else if (n > 0 && !quoteExists(r.plus_ones_evidence, reply)) {
      dropped.push({ field: 'plus_ones', reason: 'evidence not found in reply', value: n });
    } else {
      plusOnes = n;
      plusOnesEvidence = quoteExists(r.plus_ones_evidence, reply) ? String(r.plus_ones_evidence) : null;
    }
  }

  // D-36b: "we'll be there" with no number is vague company, whatever the parser said.
  if (intent === 'attending' && plusOnes === 0 && plusOnesEvidence === null) {
    const po = parsePlusOnes(reply);
    if (po.vague) {
      dropped.push({ field: 'plus_ones', reason: `0 not proven: "${po.evidence}" suggests company with no number (D-36b)`, value: 0 });
      plusOnes = null;
    }
  }

  // --- opt out
  let optOut = false;
  let optOutEvidence: string | null = null;
  if (r.opt_out === true) {
    if (quoteExists(r.opt_out_evidence, reply)) {
      optOut = true;
      optOutEvidence = String(r.opt_out_evidence);
    } else dropped.push({ field: 'opt_out', reason: 'evidence not found in reply', value: r.opt_out_evidence });
  }

  // --- dietary
  const dietary: DietaryEntry[] = [];
  if (Array.isArray(r.dietary)) {
    for (const d of r.dietary as Record<string, unknown>[]) {
      if (!d || typeof d !== 'object') continue;
      const person: Person = d.person === 'plus_one' ? 'plus_one' : 'guest';
      const rawLabel = typeof d.label === 'string' ? d.label : '';
      if (!rawLabel || !quoteExists(d.evidence, reply)) {
        dropped.push({ field: 'dietary', reason: 'evidence not found in reply', value: d });
        continue;
      }
      dietary.push({ person, label: normaliseDietaryLabel(rawLabel), raw: rawLabel, evidence: String(d.evidence) });
    }
  }

  return {
    parse: { intent, attendanceEvidence, plusOnes, plusOnesEvidence, dietary, optOut, optOutEvidence, confidence },
    dropped,
  };
}
