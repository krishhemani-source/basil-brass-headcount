// GET /api/template — downloads the blank guest-list template (.xlsx).
import ExcelJS from 'exceljs';
import { EVENT_COLS, GUEST_COLS } from '@/lib/core/validator';
import { safe } from '@/lib/http';

export const runtime = 'nodejs';

export async function GET() {
  return safe(async () => {
    const wb = new ExcelJS.Workbook();
    const g = wb.addWorksheet('Guests');
    g.addRow([...GUEST_COLS]);
    g.addRow(['G001', 'Neha Joshi', 'neha.joshi@example.com', 'Yes']);
    g.addRow(['G002', 'Arjun Mehta', 'arjun.mehta@example.com', 'No']);
    g.getRow(1).font = { bold: true };
    g.columns.forEach((c) => (c.width = 26));
    const e = wb.addWorksheet('Event');
    e.addRow([...EVENT_COLS]);
    e.addRow(['EV-01', 'Annual Client Dinner', 60, 'host@example.com', 15, 45]);
    e.getRow(1).font = { bold: true };
    e.columns.forEach((c) => (c.width = 24));
    const buf = await wb.xlsx.writeBuffer();
    return new Response(new Uint8Array(buf as ArrayBuffer), {
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': 'attachment; filename="basil-brass-guest-template.xlsx"',
      },
    });
  });
}
