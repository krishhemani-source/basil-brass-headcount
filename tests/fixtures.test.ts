import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFile, validateSheets, type ValidationResult } from '@/lib/core/validator';
import { readWorkbook } from '@/lib/excel/readWorkbook';
import manifest from '@/fixtures/manifest.json';

const DIR = path.resolve(__dirname, '../fixtures');

export async function validateFile(file: string): Promise<Pick<ValidationResult, 'errors' | 'warnings'> & Partial<ValidationResult>> {
  const bytes = new Uint8Array(readFileSync(path.join(DIR, file)));
  const fileErrors = checkFile({ filename: file, bytes });
  if (fileErrors.length) return { errors: fileErrors, warnings: [] };
  const wb = await readWorkbook(bytes);
  if ('error' in wb) return { errors: [wb.error], warnings: [] };
  return validateSheets(wb.sheets);
}

describe('every fixture produces exactly the expected codes', () => {
  for (const f of manifest) {
    it(`${f.file}: ${f.note}`, async () => {
      const r = await validateFile(f.file);
      expect(r.errors.map((e) => e.code).sort()).toEqual([...f.errors].sort());
      expect(r.warnings.map((e) => e.code).sort()).toEqual([...f.warnings].sort());
    });
  }
});

describe('details', () => {
  it('valid file yields event and 6 guests in roster order', async () => {
    const r = await validateFile('valid.xlsx');
    expect(r.ok).toBe(true);
    expect(r.event).toEqual({ eventId: 'EV-01', eventName: 'Annual Client Dinner', venueCapacity: 60, hostEmail: 'host@example.com', reminderGapMinutes: 15, rsvpWindowMinutes: 45 });
    expect(r.guests!.map((g) => g.guestId)).toEqual(['G001', 'G002', 'G003', 'G004', 'G005', 'G006']);
    expect(r.guests!.filter((g) => g.vip).map((g) => g.guestId)).toEqual(['G001', 'G004']);
  });
  it('quirks file is normalised (hyperlink email, case, blank row, vip spellings)', async () => {
    const r = await validateFile('valid-quirks.xlsx');
    expect(r.ok).toBe(true);
    expect(r.guests!.map((g) => [g.guestId, g.email, g.vip])).toEqual([
      ['G001', 'neha.joshi@example.com', true],
      ['G002', 'arjun.mehta@example.com', false],
      ['G003', 'priya.k@example.com', true],
      ['G004', 'rahul.d@example.com', false],
    ]);
    expect(r.event!.reminderGapMinutes).toBe(0.5);
  });
  it('errors carry real Excel row numbers and sheet names', async () => {
    expect((await validateFile('err-email-missing.xlsx')).errors[0]).toMatchObject({ sheet: 'Guests', row: 3 });
    expect((await validateFile('err-guest-id-duplicate.xlsx')).errors[0]).toMatchObject({ row: 6 });
    expect((await validateFile('err-guest-id-duplicate.xlsx')).errors[0].message).toContain('row 2');
    expect((await validateFile('err-capacity-zero.xlsx')).errors[0]).toMatchObject({ sheet: 'Event', row: 2 });
  });
  it('missing event_id → no subject id (caller uses [NO-EVENT-ID]); host still known', async () => {
    const r = await validateFile('err-event-id-missing.xlsx');
    expect(r.eventIdForSubject).toBeNull();
    expect(r.hostEmailForRejection).toBe('host@example.com');
  });
  it('invalid host → no rejection email address', async () => {
    expect((await validateFile('err-host-email-invalid.xlsx')).hostEmailForRejection).toBeNull();
    expect((await validateFile('err-host-email-missing.xlsx')).hostEmailForRejection).toBeNull();
  });
  it('err-many reports all nine problems in one go', async () => {
    expect((await validateFile('err-many.xlsx')).errors).toHaveLength(9);
  });
  it('a valid run on rejection gives no guests or event', async () => {
    const r = await validateFile('err-vip-invalid.xlsx');
    expect(r.ok).toBe(false);
    expect(r.guests).toEqual([]);
    expect(r.event).toBeNull();
  });
});
