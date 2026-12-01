// Builds live-test/final-test.xlsx for a real-email test. Host = GMAIL_USER from .env.local.
// Guest addresses are passed in, never stored in the code:
//   npx tsx --env-file=.env.local scripts/make-live-test.ts you@school.edu friend1@gmail.com friend2@gmail.com
import ExcelJS from 'exceljs';
import { mkdirSync, writeFileSync } from 'node:fs';

const host = process.env.GMAIL_USER ?? '';
const emails = process.argv.slice(2);
if (!host) throw new Error('GMAIL_USER is empty');
if (emails.length < 1) throw new Error('Pass 1-3 guest email addresses');
const wb = new ExcelJS.Workbook();
const g = wb.addWorksheet('Guests');
g.addRow(['guest_id', 'name', 'email', 'vip']);
emails.slice(0, 3).forEach((e, i) => g.addRow([`G00${i + 1}`, `Test guest ${i + 1}`, e, i === 0 ? 'Yes' : 'No']));
const ev = wb.addWorksheet('Event');
ev.addRow(['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes']);
ev.addRow(['LIVE-02', 'Final Test Dinner', 3, host, 3, 10]);
mkdirSync('live-test', { recursive: true });
wb.xlsx.writeBuffer().then((b) => {
  writeFileSync('live-test/final-test.xlsx', Buffer.from(b));
  console.log('wrote live-test/final-test.xlsx');
});
