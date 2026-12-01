// Builds live-test/demo-practice.xlsx for the video: 12 fictional guests, 8 seats, 2 VIPs.
// Run: npx tsx scripts/make-demo.ts
import ExcelJS from 'exceljs';
import { writeFileSync } from 'node:fs';

const people = ['Neha Joshi', 'Arjun Mehta', 'Priya Kulkarni', 'Rahul Deshpande', 'Sana Shaikh', 'Vikram Rao', 'Ananya Iyer', 'Kabir Malhotra', 'Meera Nair', 'Rohan Kapoor', 'Ishita Bose', 'Dev Patel'];
const wb = new ExcelJS.Workbook();
const g = wb.addWorksheet('Guests');
g.addRow(['guest_id', 'name', 'email', 'vip']);
people.forEach((n, i) => g.addRow([`G${String(i + 1).padStart(3, '0')}`, n, `${n.toLowerCase().replace(' ', '.')}@example.com`, i === 0 || i === 3 ? 'Yes' : 'No']));
const e = wb.addWorksheet('Event');
e.addRow(['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes']);
e.addRow(['GALA-26', 'Basil & Brass Winter Gala', 8, 'host@example.com', 15, 60]);
wb.xlsx.writeBuffer().then((b) => {
  writeFileSync('live-test/demo-practice.xlsx', Buffer.from(b));
  console.log('wrote live-test/demo-practice.xlsx');
});
