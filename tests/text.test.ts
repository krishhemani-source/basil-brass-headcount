import { describe, expect, it } from 'vitest';
import { isAutoReply, isBounce } from '@/lib/core/autoReply';
import { normaliseDietaryLabel } from '@/lib/core/dietary';
import { cleanReply, htmlToText } from '@/lib/core/replyCleaner';

describe('cleanReply (D-61)', () => {
  it('strips Gmail quote', () => {
    expect(cleanReply('Yes, coming!\n\nOn Sun, 29 Nov 2026 at 14:30, Basil <x@y.com> wrote:\n> You are invited')).toBe('Yes, coming!');
  });
  it('strips wrapped "On ... wrote:"', () => {
    expect(cleanReply('No sorry\n\nOn Sun, 29 Nov 2026 at 14:30, Basil & Brass\n<x@y.com> wrote:\n> hi')).toBe('No sorry');
  });
  it('strips Outlook header block', () => {
    expect(cleanReply('Count me in\n\nFrom: Basil <x@y.com>\nSent: Sunday\nTo: me\nSubject: invite\n\nYou are invited')).toBe('Count me in');
  });
  it('strips signature and mobile footer', () => {
    expect(cleanReply('Yes +1\n-- \nNeha Joshi\nCEO')).toBe('Yes +1');
    expect(cleanReply('yes\n\nSent from my iPhone')).toBe('yes');
  });
  it('drops > quoted lines in the middle', () => {
    expect(cleanReply('> are you coming?\nyes\n> plus ones?\njust me')).toBe('yes\njust me');
  });
  it('html to text', () => {
    expect(cleanReply(htmlToText('<div>Yes&nbsp;coming</div><blockquote>old</blockquote>'))).toBe('Yes coming');
  });
});

describe('isAutoReply / isBounce (D-55/56)', () => {
  it.each([
    [{ 'Auto-Submitted': 'auto-replied' }, 'Re: invite', ''],
    [{ 'X-Autoreply': 'yes' }, 'Re: invite', ''],
    [{ Precedence: 'auto_reply' }, 'x', ''],
    [{}, 'Automatic reply: [EV-01] invite', ''],
    [{}, 'Out of Office: back Monday', ''],
    [{}, 'Re: [EV-01] invite', "I'm currently out of the office until Monday"],
  ])('auto: %j %s', (h, s, b) => expect(isAutoReply(h, s, b)).toBe(true));
  it('normal replies are not auto', () => {
    expect(isAutoReply({ 'Auto-Submitted': 'no' }, 'Re: [EV-01] invite', 'yes')).toBe(false);
    expect(isAutoReply({}, 'Re: [EV-01] invite', 'I was out of office last week but yes I can come')).toBe(false);
  });
  it('bounces', () => {
    expect(isBounce({}, 'MAILER-DAEMON@googlemail.com')).toBe(true);
    expect(isBounce({ 'content-type': 'multipart/report; report-type=delivery-status' }, 'x@y.com')).toBe(true);
    expect(isBounce({}, 'neha@example.com')).toBe(false);
  });
});

describe('dietary vocabulary (D-74)', () => {
  it.each([
    ['veg', 'vegetarian'], ['Pure Veg', 'vegetarian'], ['vegan', 'vegan'], ['Jain', 'jain'], ['eggetarian', 'eggetarian'],
    ['no gluten', 'gluten-free'], ['lactose intolerant', 'dairy-free'], ['peanut allergy', 'nut allergy'],
    ['allergic to prawns', 'seafood allergy'], ['diabetic', 'diabetic'], ['non-veg', 'other'], ['pescatarian', 'other'], ['halal', 'halal'],
  ])('%s → %s', (raw, label) => expect(normaliseDietaryLabel(raw)).toBe(label));
});
