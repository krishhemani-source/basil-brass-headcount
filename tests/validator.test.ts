import { describe, expect, it } from 'vitest';
import { checkFile, isValidEmail, normName, validateSheets } from '@/lib/core/validator';

describe('isValidEmail (D-18)', () => {
  it.each(['a@b.co', 'neha.joshi@example.com', 'x+tag@gmail.com', "o'neil@x.in"])('accepts %s', (e) => expect(isValidEmail(e)).toBe(true));
  it.each(['', 'a', 'a@', '@b.com', 'a@b', 'a b@c.com', 'a@@b.com', 'a@b..com', 'a@.b.com', 'a@b.c'])('rejects %s', (e) => expect(isValidEmail(e)).toBe(false));
});

describe('checkFile', () => {
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
  it('missing', () => expect(checkFile(null)[0].code).toBe('FILE_MISSING'));
  it('empty', () => expect(checkFile({ filename: 'a.xlsx', bytes: new Uint8Array() })[0].code).toBe('FILE_EMPTY'));
  it('too large', () => expect(checkFile({ filename: 'a.xlsx', bytes: new Uint8Array(5 * 1024 * 1024) })[0].code).toBe('FILE_TOO_LARGE'));
  it('csv', () => expect(checkFile({ filename: 'a.csv', bytes: new Uint8Array([97, 98]) })[0].code).toBe('FILE_NOT_XLSX'));
  it('zip content with a weird name is allowed through to the Excel reader', () => expect(checkFile({ filename: 'upload', bytes: zip })).toEqual([]));
  it('ok', () => expect(checkFile({ filename: 'a.xlsx', bytes: zip })).toEqual([]));
});

describe('names (D-14)', () => {
  it('ignores case, spaces, underscores', () => {
    expect(normName(' Guest ID ')).toBe(normName('guest_id'));
    expect(normName('GUESTS')).toBe('guests');
  });
  it('guest rows with only whitespace are skipped', () => {
    const r = validateSheets([
      { name: 'Guests', rows: [{ rowNumber: 1, cells: ['guest_id', 'name', 'email', 'vip'] }, { rowNumber: 2, cells: ['  ', '', '', ''] }, { rowNumber: 3, cells: ['G1', 'A', 'a@x.com', 'no'] }] },
      { name: 'Event', rows: [{ rowNumber: 1, cells: ['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes'] }, { rowNumber: 2, cells: ['E', 'n', '10', 'h@x.com', '1', '5'] }] },
    ]);
    expect(r.ok).toBe(true);
    expect(r.guests).toHaveLength(1);
    expect(r.guests[0].excelRow).toBe(3);
  });
});
