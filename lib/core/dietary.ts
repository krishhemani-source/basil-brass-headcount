import { DIETARY_VOCAB, type DietaryEntry, type DietaryLabel } from './types';

// Synonyms → fixed vocabulary (D-74). Code decides the bucket, not the model.
const SYNONYMS: [RegExp, DietaryLabel][] = [
  [/\bjain\b/, 'jain'],
  [/\begg(e|i)?tarian\b|\beggitarian\b/, 'eggetarian'],
  [/\bvegan\b|\bplant[- ]based\b/, 'vegan'],
  [/(?<!non[- ]?)\b(vegetarian|veggie|pure veg|veg)\b/, 'vegetarian'],
  [/\bhalal\b/, 'halal'],
  [/\bkosher\b/, 'kosher'],
  [/\bgluten\b|\bceliac\b|\bcoeliac\b/, 'gluten-free'],
  [/\bdairy\b|\blactose\b/, 'dairy-free'],
  [/\bnuts?\b|\bpeanuts?\b|\bcashews?\b|\balmonds?\b/, 'nut allergy'],
  [/\bseafood\b|\bshellfish\b|\bprawns?\b|\bshrimps?\b|\bfish\b|\bcrabs?\b/, 'seafood allergy'],
  [/\bdiabet(ic|es)\b|\bsugar[- ]free\b|\bno sugar\b/, 'diabetic'],
];

export function normaliseDietaryLabel(raw: string): DietaryLabel {
  const s = raw.toLowerCase().trim();
  if ((DIETARY_VOCAB as readonly string[]).includes(s)) return s as DietaryLabel;
  for (const [re, label] of SYNONYMS) if (re.test(s)) return label;
  return 'other';
}

/** Finds every vocabulary label mentioned in a piece of text (used by the rule parser). */
export function findDietaryMentions(text: string): { label: DietaryLabel; match: string }[] {
  const s = text.toLowerCase();
  const out: { label: DietaryLabel; match: string }[] = [];
  for (const [re, label] of SYNONYMS) {
    const m = re.exec(s);
    if (m && !out.some((o) => o.label === label)) out.push({ label, match: m[0] });
  }
  return out;
}

/**
 * Per-person dietary counts for ONE seated guest (D-73):
 * - the guest's own labels count once each;
 * - plus-one entries count per entry, capped at plusOnes for each label.
 */
export function dietaryCountsForParty(entries: DietaryEntry[], plusOnes: number): Map<DietaryLabel, number> {
  const counts = new Map<DietaryLabel, number>();
  const guestLabels = new Set(entries.filter((e) => e.person === 'guest').map((e) => e.label));
  for (const l of guestLabels) counts.set(l, (counts.get(l) ?? 0) + 1);
  const po = new Map<DietaryLabel, number>();
  for (const e of entries.filter((e) => e.person === 'plus_one')) po.set(e.label, (po.get(e.label) ?? 0) + 1);
  for (const [l, n] of po) counts.set(l, (counts.get(l) ?? 0) + Math.min(n, plusOnes));
  return counts;
}
