import { findDietaryMentions } from './dietary';
import type { ClarifyAsk, Person, RawParse } from './types';

// Keyword fallback (D-75). Deliberately cautious: when in doubt it says "unclear",
// which costs one clarification email instead of a wrong seat.
// Every evidence string is an exact slice of the input, so checkParse() accepts it.

const NUM: Record<string, number> = {
  zero: 0, one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};
const NUM_WORD = '(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)';
const toNum = (s: string) => (/^\d+$/.test(s) ? Number(s) : NUM[s.toLowerCase()]);

const OPT_OUT = [
  /\bstop (e-?mailing|emailing|sending|messaging|contacting|spamming)( me)?\b/i,
  /\bunsubscribe\b/i,
  /\bremove me\b/i,
  /\btake me off\b/i,
  /\bdo not (e-?mail|contact|message) me\b/i,
  /\bdon'?t (e-?mail|contact|message) me\b/i,
  /\bno more (e-?mails|reminders|messages)\b/i,
  /\bleave me alone\b/i,
  /^\s*stop\s*[.!]*\s*$/i, // the email footer says: reply "stop"
];

const DECLINE = [
  /\b(can'?t|cannot|can not|won'?t be able to|will not be able to|unable to|not able to)\s+(make it|come|attend|join|be there|make)\b/i,
  /\bwon'?t be (coming|attending|there|joining)\b/i,
  /\b(not|n't) (be )?(coming|attending|joining)\b/i,
  /\bwill have to (pass|skip|miss)\b/i,
  /\b(must|have to|need to) (decline|pass|miss)\b/i,
  /\b(regretfully|unfortunately),? (i|we) (can'?t|cannot|won'?t|will not)\b/i,
  /\bcount me out\b/i,
  /\bi('?m| am) out\b/i,
  /\b(i|we) (decline|regret)\b/i,
  /^\s*no\b(?! (problem|worries|issue))/i,
  /\bnot this time\b/i,
  // live test: "Sorry, not possible"
  /\b(not|won'?t be|will not be|isn'?t|is not|wouldn'?t be|would not be) possible\b/i,
  /\b(i('?m| am)|we('?re| are)|i'?ll be|i will be) (not available|unavailable|not free|busy|away|out of town|travell?ing)\b/i,
  /\bnot going to (make it|come|attend|be there)\b/i,
  /\b(i'?ll|i will|we'?ll|we will) (have to )?(pass|skip|sit this one out)\b/i,
  /\bsit this one out\b/i,
];

const UNCLEAR = [
  /\bmaybe\b/i,
  /\bnot sure\b/i,
  /\bunsure\b/i,
  /\blet me (check|see|confirm|get back)\b/i,
  /\bwill (confirm|let you know|get back)\b/i,
  /\b(might|may) (come|attend|make it|be able)\b/i,
  /\btentative(ly)?\b/i,
  /\bperhaps\b/i,
  /\bprobably\b/i,
  /\bif i can\b/i,
  /\bdepends\b/i,
  /\bnot certain\b/i,
  /\btbc\b|\btbd\b/i,
];

const ATTEND = [
  /\b(yes|yep|yeah|yup|sure|absolutely|definitely|certainly|of course)\b/i,
  /\bcount (me|us) in\b/i,
  /\b(i|we)('ll| will| shall) (be there|come|attend|join|make it)\b/i,
  /\b(i|we)('m| am|'re| are) (coming|attending|in|joining)\b/i,
  /\b(will|would love to|happy to|glad to|delighted to) (attend|come|join|be there)\b/i,
  /\bsee you (there|then)\b/i,
  /\bconfirm(ed|ing)? (my )?(attendance|presence)\b/i,
  /\bi accept\b|\bhappy to accept\b/i,
  /\bwouldn'?t miss it\b/i,
  /\bcan'?t wait\b/i,
  /\blooking forward to (it|the|attending|coming|joining)\b/i,
  /\bbe there\b/i,
  /\battending\b/i,
  /^\s*(yes,? )?coming\b/i,
];

const RELATIONS =
  'wife|husband|partner|spouse|fianc[eé]e?|girlfriend|boyfriend|son|daughter|mother|father|mom|mum|dad|colleague|friend|brother|sister|boss|assistant|date|plus[- ]?one|mother-in-law|father-in-law|cousin|nephew|niece|guest';
const VAGUE =
  /\b(family|kids|children|friends|colleagues|some people|a few (people|friends|others)|others|my team|the team|folks|people|guests|relatives|parents|in-laws)\b/i;

function first(res: RegExp[], text: string): RegExpExecArray | null {
  let best: RegExpExecArray | null = null;
  for (const re of res) {
    const m = re.exec(text);
    if (m && (best === null || m.index < best.index)) best = m;
  }
  return best;
}

export function parsePlusOnes(text: string): { n: number | null; evidence: string | null; vague: boolean } {
  const t = text;
  let m: RegExpExecArray | null;
  if ((m = /\b(just me|only me|just myself|only myself|by myself|on my own|alone|solo|coming alone|no plus[- ]?ones?|no guests?|nobody else|no one else)\b/i.exec(t))) return { n: 0, evidence: m[0], vague: false };
  if ((m = /\+\s?(\d{1,2})\b/.exec(t))) return { n: Number(m[1]), evidence: m[0], vague: false };
  if ((m = new RegExp(`\\b(the )?${NUM_WORD} of us\\b`, 'i').exec(t))) return { n: Math.max(0, toNum(m[2]) - 1), evidence: m[0], vague: false };
  if ((m = /\bboth of us\b/i.exec(t))) return { n: 1, evidence: m[0], vague: false };
  if ((m = new RegExp(`\\b(my|our) (${RELATIONS}) and (i|me)\\b`, 'i').exec(t))) return { n: 1, evidence: m[0], vague: false };
  if ((m = /\b(we|we'll|we will) (both|both be|both come)\b|\bboth (come|coming|attend|attending)\b/i.exec(t))) return { n: 1, evidence: m[0], vague: false };
  if ((m = new RegExp(`\\b(party|table|group) of ${NUM_WORD}\\b`, 'i').exec(t))) return { n: Math.max(0, toNum(m[2]) - 1), evidence: m[0], vague: false };
  if ((m = new RegExp(`\\bwe('ll| will) be ${NUM_WORD}\\b`, 'i').exec(t))) return { n: Math.max(0, toNum(m[2]) - 1), evidence: m[0], vague: false };
  if ((m = new RegExp(`\\b${NUM_WORD} (people|persons|pax|guests?) (in total|total|altogether)\\b`, 'i').exec(t))) return { n: Math.max(0, toNum(m[1]) - 1), evidence: m[0], vague: false };
  if ((m = new RegExp(`\\b(bring(ing)?|with|plus|and) ${NUM_WORD} (more |other |extra |additional )?(guests?|people|persons|others?|friends?|colleagues?|kids|children|family members)\\b`, 'i').exec(t)))
    return { n: toNum(m[3]), evidence: m[0], vague: false };
  if ((m = /\bplus[- ]?one\b|\bplus 1\b/i.exec(t))) return { n: 1, evidence: m[0], vague: false };
  // "with my wife and son" → count each relation word in that phrase
  if ((m = new RegExp(`\\b(with|w\\/|w|bring(ing)?|and|plus|accompanied by)\\s*(my|our)\\s+((${RELATIONS})(\\s*(,|and|&)\\s*(my\\s+)?(${RELATIONS}))*)\\b`, 'i').exec(t))) {
    const rels = m[4].match(new RegExp(`\\b(${RELATIONS})\\b`, 'gi')) ?? [];
    return { n: rels.length, evidence: m[0], vague: false };
  }
  if ((m = VAGUE.exec(t))) return { n: null, evidence: m[0], vague: true };
  if ((m = /\b(we|us)\b(?! (look forward))/i.exec(t)) && /\b(we('ll| will| are|'re)|count us)\b/i.test(t)) return { n: null, evidence: m[0], vague: true };
  return { n: 0, evidence: null, vague: false };
}

function dietaryEntries(text: string, plusOnes: number) {
  const out: { person: Person; label: string; evidence: string }[] = [];
  // Split into clauses so "I'm veg, my wife is vegan" attributes correctly.
  const clauses = text.split(/[.;!?\n]|,(?!\d)|\bbut\b/i).map((c) => c.trim()).filter(Boolean);
  for (const clause of clauses) {
    const mentions = findDietaryMentions(clause);
    if (mentions.length === 0) continue;
    if (/\b(no|none|nothing|any)\b.*\b(restrictions?|requirements?|preferences?)\b/i.test(clause) && !/\b(vegan|veg|jain|halal|allerg)/i.test(clause)) continue;
    const everyone = /\b(both|all of us|we('re| are)( all)?|everyone|all)\b/i.test(clause);
    const other = new RegExp(`\\b(${RELATIONS}|he|she|they|him|her|them|one|one of them|the other|other)\\b`, 'i').test(clause) && !/\b(i|i'm|i am|me|my self|myself)\b/i.test(clause.replace(/\bmy\b/gi, ''));
    for (const { label } of mentions) {
      if (everyone) {
        out.push({ person: 'guest', label, evidence: clause });
        for (let k = 0; k < plusOnes; k++) out.push({ person: 'plus_one', label, evidence: clause });
      } else if (other && plusOnes > 0) {
        out.push({ person: 'plus_one', label, evidence: clause });
      } else {
        out.push({ person: 'guest', label, evidence: clause });
      }
    }
  }
  return out;
}

export function ruleParse(text: string, asked?: ClarifyAsk | null): RawParse {
  // Straighten curly quotes (same length, so slices stay valid evidence: D-03 treats them as equal).
  const t = (text ?? '').replace(/[\u2018\u2019\u201B\u2032]/g, "'").replace(/[\u201C\u201D\u201F\u2033]/g, '"');
  const opt = first(OPT_OUT, t);
  const dec = first(DECLINE, t);
  const unc = first(UNCLEAR, t);
  const att = first(ATTEND, t);
  let po = parsePlusOnes(t);
  const bare = new RegExp(`^\\s*${NUM_WORD}\\s*[.!]?\\s*$`, 'i').exec(t);
  if (asked === 'party_size' && bare) po = { n: toNum(bare[1]), evidence: bare[1], vague: false }; // D-36a: we asked "not counting yourself"

  let intent: RawParse['intent'] = 'no_rsvp_content';
  let ev: string | null = null;
  if (dec) [intent, ev] = ['declined', dec[0]];
  else if (unc) [intent, ev] = ['unclear', unc[0]];
  else if (att) [intent, ev] = ['attending', att[0]];
  else if (asked === 'party_size' && po.evidence && !po.vague) [intent, ev] = ['attending', po.evidence];
  else if (po.evidence && !po.vague && po.n !== null && po.n > 0) [intent, ev] = ['attending', po.evidence]; // "+2, one is vegan"

  const plusOnes = intent === 'attending' ? po.n : null;
  return {
    intent,
    attendance_evidence: ev,
    plus_ones: plusOnes,
    plus_ones_evidence: intent === 'attending' ? po.evidence : null,
    dietary: intent === 'attending' ? dietaryEntries(t, plusOnes ?? 0) : [],
    opt_out: !!opt,
    opt_out_evidence: opt ? opt[0] : null,
    confidence: intent === 'attending' || intent === 'declined' ? 0.75 : 0.5,
  };
}
