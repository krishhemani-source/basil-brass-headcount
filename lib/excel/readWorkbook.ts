import ExcelJS from 'exceljs';
import type { Issue, SheetData } from '../core/validator';

/** D-15: turn any exceljs cell value into the text a person would see. */
export function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(10)));
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join('').trim();
    if ('text' in o) return cellText(o.text); // hyperlink cell
    if ('result' in o) return cellText(o.result); // formula
    if ('error' in o) return '';
  }
  return String(v).trim();
}

/** Reads an .xlsx buffer into plain rows. Never throws. */
export async function readWorkbook(bytes: Uint8Array): Promise<{ sheets: SheetData[] } | { error: Issue }> {
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
    const sheets: SheetData[] = wb.worksheets.map((ws) => {
      const rows: SheetData['rows'] = [];
      ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        const cells: string[] = [];
        const n = Math.max(row.cellCount, row.actualCellCount);
        for (let c = 1; c <= n; c++) cells.push(cellText(row.getCell(c).value));
        if (cells.some((x) => x !== '')) rows.push({ rowNumber, cells });
      });
      return { name: ws.name, rows };
    });
    return { sheets };
  } catch (e) {
    return { error: { code: 'FILE_CORRUPT', sheet: null, row: null, message: `The Excel file could not be read (${(e as Error).message?.slice(0, 120) ?? 'unknown error'}).` } };
  }
}
