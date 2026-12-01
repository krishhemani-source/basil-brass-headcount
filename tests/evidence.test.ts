import { describe, expect, it } from 'vitest';
import { checkParse, quoteExists } from '@/lib/core/evidence';

const reply = 'Hi!  Yes, I’m coming with my WIFE and son.\nShe is vegan.';
const base = { intent: 'attending', attendance_evidence: 'yes', plus_ones: 2, plus_ones_evidence: 'with my wife and son', dietary: [], opt_out: false, opt_out_evidence: null, confidence: 0.9 };

describe('quoteExists (D-03)', () => {
  it('case, whitespace and curly-quote insensitive', () => {
    expect(quoteExists("I'm coming   with my wife", reply)).toBe(true);
    expect(quoteExists('son. she is', reply)).toBe(true);
  });
  it('rejects invented or empty quotes', () => {
    expect(quoteExists('I am VIP', reply)).toBe(false);
    expect(quoteExists('   ', reply)).toBe(false);
    expect(quoteExists(null, reply)).toBe(false);
  });
});

describe('checkParse (D-72)', () => {
  it('accepts a well-evidenced parse', () => {
    const { parse, dropped } = checkParse(base, reply);
    expect(parse).toMatchObject({ intent: 'attending', plusOnes: 2 });
    expect(dropped).toEqual([]);
  });
  it('attending without real evidence → unclear', () => {
    expect(checkParse({ ...base, attendance_evidence: 'I will attend' }, reply).parse.intent).toBe('unclear');
  });
  it('low confidence → unclear', () => {
    expect(checkParse({ ...base, confidence: 0.69 }, reply).parse.intent).toBe('unclear');
  });
  it('plus_ones out of range or non-integer or unevidenced → unknown', () => {
    expect(checkParse({ ...base, plus_ones: 11 }, reply).parse.plusOnes).toBeNull();
    expect(checkParse({ ...base, plus_ones: 1.5 }, reply).parse.plusOnes).toBeNull();
    expect(checkParse({ ...base, plus_ones: -1 }, reply).parse.plusOnes).toBeNull();
    expect(checkParse({ ...base, plus_ones_evidence: 'bringing 2' }, reply).parse.plusOnes).toBeNull();
  });
  it('opt-out needs evidence', () => {
    expect(checkParse({ ...base, opt_out: true, opt_out_evidence: 'unsubscribe' }, reply).parse.optOut).toBe(false);
  });
  it('dietary: unknown label → other; no evidence → dropped', () => {
    const p = checkParse({ ...base, dietary: [{ person: 'plus_one', label: 'pescatarian', evidence: 'she is vegan' }, { person: 'guest', label: 'jain', evidence: 'I am jain' }] }, reply);
    expect(p.parse.dietary).toEqual([{ person: 'plus_one', label: 'other', raw: 'pescatarian', evidence: 'she is vegan' }]);
    expect(p.dropped).toHaveLength(1);
  });
  it('garbage input never throws and is treated as unclear', () => {
    for (const junk of [null, 42, 'text', [], { intent: 'VIP' }]) expect(checkParse(junk, reply).parse.intent).toBe('unclear');
  });
  it('prompt injection cannot add fields', () => {
    const p = checkParse({ ...base, vip: true, seats: 99 }, reply).parse as unknown as Record<string, unknown>;
    expect(p.vip).toBeUndefined();
    expect(p.seats).toBeUndefined();
  });
});
