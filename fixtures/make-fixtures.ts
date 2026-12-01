// Generates fixtures/*.xlsx plus fixtures/manifest.json (expected error/warning codes).
// Run:  npm run fixtures
import ExcelJS from 'exceljs';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
type Row = (string | number | boolean | null | { text: string; hyperlink: string })[];
interface Spec { guests?: Row[] | null; event?: Row[] | null; guestsName?: string; eventName?: string; extraSheets?: string[] }

const GH = ['guest_id', 'name', 'email', 'vip'];
const EH = ['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes'];
const G: Row[] = [
  ['G001', 'Neha Joshi', 'neha.joshi@example.com', 'Yes'],
  ['G002', 'Arjun Mehta', 'arjun.mehta@example.com', 'No'],
  ['G003', 'Priya Kulkarni', 'priya.k@example.com', 'No'],
  ['G004', 'Rahul Deshpande', 'rahul.d@example.com', 'Yes'],
  ['G005', 'Sana Shaikh', 'sana.shaikh@example.com', 'No'],
  ['G006', 'Vikram Rao', 'vikram.rao@example.com', 'No'],
];
const E: Row = ['EV-01', 'Annual Client Dinner', 60, 'host@example.com', 15, 45];
const ev = (i: number, v: Row[number]) => { const r = [...E]; r[i] = v; return [EH, r]; };
const gv = (rowIdx: number, col: number, v: Row[number]) => { const rows = G.map((r) => [...r]); rows[rowIdx][col] = v; return [GH, ...rows]; };

async function build(file: string, s: Spec) {
  const wb = new ExcelJS.Workbook();
  if (s.guests !== null) {
    const ws = wb.addWorksheet(s.guestsName ?? 'Guests');
    for (const r of s.guests ?? [GH, ...G]) ws.addRow(r);
  }
  if (s.event !== null) {
    const ws = wb.addWorksheet(s.eventName ?? 'Event');
    for (const r of s.event ?? [EH, E]) ws.addRow(r);
  }
  for (const n of s.extraSheets ?? []) wb.addWorksheet(n);
  const buf = await wb.xlsx.writeBuffer();
  writeFileSync(path.join(DIR, file), Buffer.from(buf));
  return Buffer.from(buf);
}

interface Expect { file: string; errors: string[]; warnings: string[]; note: string }
const manifest: Expect[] = [];
const add = (file: string, errors: string[], warnings: string[], note: string) => manifest.push({ file, errors, warnings, note });

async function main() {
  mkdirSync(DIR, { recursive: true });

  // ---------- valid
  const valid = await build('valid.xlsx', {});
  add('valid.xlsx', [], [], '6 guests, EV-01, capacity 60, gap 15, window 45');

  await build('valid-quirks.xlsx', {
    guestsName: ' guests ', eventName: 'EVENT',
    guests: [
      ['Guest ID', 'Name', 'EMAIL', 'V I P'],
      ['G001', 'Neha Joshi', { text: 'Neha.Joshi@Example.com', hyperlink: 'mailto:neha.joshi@example.com' }, 'y'],
      [null, null, null, null],
      ['G002', 'Arjun Mehta', '  arjun.mehta@example.com ', 'FALSE'],
      ['G003', 'Priya Kulkarni', 'priya.k@example.com', 'VIP'],
      ['G004', 'Rahul Deshpande', 'rahul.d@example.com', 0],
    ],
    event: [['Event ID', 'Event Name', 'Venue Capacity', 'Host Email', 'Reminder Gap Minutes', 'RSVP Window Minutes'], ['EV-02', 'Quirks Dinner', 60.0, 'host@example.com', 0.5, 2]],
  });
  add('valid-quirks.xlsx', [], [], 'odd sheet/header spacing+case, hyperlinked email, blank row, vip y/FALSE/VIP/0, decimal gap');

  await build('warnings.xlsx', {
    guests: [[...GH, 'phone'], ['G001', '', 'a@example.com', 'Yes'], ['G002', 'Bo', 'b@example.com', '']],
    event: [EH, ['EV-03', 'Long Window', 10, 'host@example.com', 200, 150], ['EV-99', 'Second row', 5, 'x@example.com', 1, 2]],
  });
  add('warnings.xlsx', [], ['EXTRA_COLUMNS', 'NAME_MISSING', 'VIP_BLANK', 'MULTIPLE_EVENT_ROWS', 'WINDOW_LONG', 'NO_REMINDERS_FIT'], 'proceeds with warnings');

  // ---------- file-level
  writeFileSync(path.join(DIR, 'err-not-xlsx.csv'), 'guest_id,name,email,vip\nG001,Neha,neha@example.com,Yes\n');
  add('err-not-xlsx.csv', ['FILE_NOT_XLSX'], [], 'a CSV');
  writeFileSync(path.join(DIR, 'err-corrupt.xlsx'), valid.subarray(0, Math.floor(valid.length / 2)));
  add('err-corrupt.xlsx', ['FILE_CORRUPT'], [], 'valid file cut in half');
  writeFileSync(path.join(DIR, 'err-renamed-text.xlsx'), 'this is not really excel');
  add('err-renamed-text.xlsx', ['FILE_CORRUPT'], [], 'text file renamed to .xlsx');
  writeFileSync(path.join(DIR, 'err-empty.xlsx'), Buffer.alloc(0));
  add('err-empty.xlsx', ['FILE_EMPTY'], [], '0 bytes');
  await build('err-blank-workbook.xlsx', { guests: null, event: null, extraSheets: ['Sheet1'] });
  add('err-blank-workbook.xlsx', ['FILE_EMPTY'], [], 'workbook with one blank sheet');

  // ---------- structure
  await build('err-no-guests-sheet.xlsx', { guests: null });
  add('err-no-guests-sheet.xlsx', ['SHEET_MISSING'], [], 'Guests sheet missing');
  await build('err-no-event-sheet.xlsx', { event: null });
  add('err-no-event-sheet.xlsx', ['SHEET_MISSING'], [], 'Event sheet missing');
  await build('err-column-missing.xlsx', { guests: [['guest_id', 'name', 'vip'], ['G001', 'Neha', 'Yes']], event: [EH.filter((c) => c !== 'venue_capacity'), ['EV-01', 'Dinner', 'host@example.com', 15, 45]] });
  add('err-column-missing.xlsx', ['COLUMN_MISSING', 'COLUMN_MISSING'], [], 'Guests lacks email; Event lacks venue_capacity');
  await build('err-guests-empty.xlsx', { guests: [GH] });
  add('err-guests-empty.xlsx', ['GUESTS_EMPTY'], [], 'header only');
  await build('err-too-many-guests.xlsx', { guests: [GH, ...Array.from({ length: 501 }, (_, i) => [`G${i + 1}`, `Guest ${i + 1}`, `g${i + 1}@example.com`, 'No'])] });
  add('err-too-many-guests.xlsx', ['TOO_MANY_GUESTS'], [], '501 guests (D-22 cap)');

  // ---------- guest rows
  await build('err-email-missing.xlsx', { guests: gv(1, 2, null) });
  add('err-email-missing.xlsx', ['EMAIL_MISSING'], [], 'G002 has no email (row 3)');
  await build('err-email-invalid.xlsx', { guests: gv(2, 2, 'priya.at.example.com') });
  add('err-email-invalid.xlsx', ['EMAIL_INVALID'], [], 'G003 bad email (row 4)');
  await build('err-guest-id-missing.xlsx', { guests: gv(3, 0, null) });
  add('err-guest-id-missing.xlsx', ['GUEST_ID_MISSING'], [], 'row 5 no guest_id');
  await build('err-guest-id-duplicate.xlsx', { guests: gv(4, 0, 'g001') });
  add('err-guest-id-duplicate.xlsx', ['GUEST_ID_DUPLICATE'], [], 'row 6 reuses G001 (case-insensitive)');
  await build('err-email-duplicate.xlsx', { guests: gv(5, 2, 'NEHA.JOSHI@example.com') });
  add('err-email-duplicate.xlsx', ['EMAIL_DUPLICATE'], [], 'row 7 reuses Neha\'s email');
  await build('err-vip-invalid.xlsx', { guests: gv(1, 3, 'maybe') });
  add('err-vip-invalid.xlsx', ['VIP_INVALID'], [], 'vip = maybe');

  // ---------- event row
  await build('err-event-row-missing.xlsx', { event: [EH] });
  add('err-event-row-missing.xlsx', ['EVENT_ROW_MISSING'], [], 'Event header only');
  await build('err-event-id-missing.xlsx', { event: ev(0, null) });
  add('err-event-id-missing.xlsx', ['EVENT_ID_MISSING'], [], 'subject must use [NO-EVENT-ID]');
  await build('err-host-email-missing.xlsx', { event: ev(3, null) });
  add('err-host-email-missing.xlsx', ['HOST_EMAIL_MISSING'], [], 'no rejection email possible');
  await build('err-host-email-invalid.xlsx', { event: ev(3, 'host@@example') });
  add('err-host-email-invalid.xlsx', ['HOST_EMAIL_INVALID'], [], 'no rejection email possible');
  await build('err-capacity-zero.xlsx', { event: ev(2, 0) });
  add('err-capacity-zero.xlsx', ['CAPACITY_INVALID'], [], 'capacity 0');
  await build('err-capacity-decimal.xlsx', { event: ev(2, 12.5) });
  add('err-capacity-decimal.xlsx', ['CAPACITY_INVALID'], [], 'capacity 12.5');
  await build('err-capacity-text.xlsx', { event: ev(2, 'sixty') });
  add('err-capacity-text.xlsx', ['CAPACITY_INVALID'], [], 'capacity "sixty"');
  await build('err-capacity-negative.xlsx', { event: ev(2, -5) });
  add('err-capacity-negative.xlsx', ['CAPACITY_INVALID'], [], 'capacity -5');
  await build('err-gap-invalid.xlsx', { event: ev(4, 0) });
  add('err-gap-invalid.xlsx', ['REMINDER_GAP_INVALID'], [], 'gap 0');
  await build('err-window-invalid.xlsx', { event: ev(5, 'abc') });
  add('err-window-invalid.xlsx', ['WINDOW_INVALID'], [], 'window "abc"');

  // ---------- everything at once
  await build('err-many.xlsx', {
    guests: [GH, ['G001', 'A', 'bad-email', 'Yes'], ['G001', 'B', 'b@example.com', 'perhaps'], [null, 'C', null, 'No']],
    event: [EH, [null, 'Broken', 'lots', 'host@example.com', -1, 0]],
  });
  add('err-many.xlsx', ['EMAIL_INVALID', 'GUEST_ID_DUPLICATE', 'VIP_INVALID', 'GUEST_ID_MISSING', 'EMAIL_MISSING', 'EVENT_ID_MISSING', 'CAPACITY_INVALID', 'REMINDER_GAP_INVALID', 'WINDOW_INVALID'], [], 'nine problems reported in one response');

  writeFileSync(path.join(DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`wrote ${manifest.length} fixtures`);
}
main();
