// Pure preflight validation (D-11..D-23). Input is plain text rows; the Excel
// reading lives in lib/excel/readWorkbook.ts so this file stays testable.

export interface Issue {
  code: string;
  sheet: string | null;
  row: number | null;
  message: string;
}

export interface SheetData {
  name: string;
  rows: { rowNumber: number; cells: string[] }[]; // first row = header
}

export interface ValidGuest {
  guestId: string;
  name: string;
  email: string;
  vip: boolean;
  excelRow: number;
  rosterOrder: number;
}
export interface ValidEvent {
  eventId: string;
  eventName: string;
  venueCapacity: number;
  hostEmail: string;
  reminderGapMinutes: number;
  rsvpWindowMinutes: number;
}

export interface ValidationResult {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  event: ValidEvent | null;
  guests: ValidGuest[];
  /** best-effort values for the rejection email even when invalid */
  eventIdForSubject: string | null;
  hostEmailForRejection: string | null;
}

export const MAX_BYTES = 4 * 1024 * 1024;
export const MAX_GUESTS = 500;

export const GUEST_COLS = ['guest_id', 'name', 'email', 'vip'] as const;
export const EVENT_COLS = ['event_id', 'event_name', 'venue_capacity', 'host_email', 'reminder_gap_minutes', 'rsvp_window_minutes'] as const;

/** D-14 */
export const normName = (s: string) => (s ?? '').toLowerCase().replace(/[\s_]+/g, '');

/** D-18 */
export function isValidEmail(s: string): boolean {
  if (!s || /\s/.test(s)) return false;
  const parts = s.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || !domain) return false;
  if (!/^[^.].*\.[a-z]{2,}$/i.test(domain) || domain.includes('..')) return false;
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local) && /^[a-z0-9.-]+$/i.test(domain);
}

const VIP_YES = ['yes', 'y', 'true', '1', 'vip'];
const VIP_NO = ['no', 'n', 'false', '0'];

/** Basic file checks before Excel parsing (D-22). */
export function checkFile(file: { filename: string; bytes: Uint8Array } | null): Issue[] {
  const e = (code: string, message: string): Issue[] => [{ code, sheet: null, row: null, message }];
  if (!file) return e('FILE_MISSING', 'No file was uploaded. Send the .xlsx file as multipart form data (field "file").');
  if (file.bytes.length === 0) return e('FILE_EMPTY', 'The uploaded file is empty (0 bytes).');
  if (file.bytes.length > MAX_BYTES) return e('FILE_TOO_LARGE', `The file is larger than ${MAX_BYTES / 1024 / 1024} MB.`);
  const isZip = file.bytes[0] === 0x50 && file.bytes[1] === 0x4b && file.bytes[2] === 0x03 && file.bytes[3] === 0x04;
  if (!/\.xlsx$/i.test(file.filename || '') && !isZip) return e('FILE_NOT_XLSX', `"${file.filename}" is not an .xlsx file. Please use the Excel template.`);
  if (!isZip) {
    if (/\.xlsx$/i.test(file.filename || '')) return e('FILE_CORRUPT', 'The file is named .xlsx but is not a valid Excel file (it may be damaged or renamed).');
    return e('FILE_NOT_XLSX', 'This is not an .xlsx file.');
  }
  return [];
}

function parsePositive(s: string): number | null {
  const t = (s ?? '').trim();
  if (!/^[+]?(\d+(\.\d+)?|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function validateSheets(sheets: SheetData[]): ValidationResult {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const err = (code: string, sheet: string | null, row: number | null, message: string) => errors.push({ code, sheet, row, message });
  const warn = (code: string, sheet: string | null, row: number | null, message: string) => warnings.push({ code, sheet, row, message });

  const result = (event: ValidEvent | null, guests: ValidGuest[], eventId: string | null, host: string | null): ValidationResult => ({
    ok: errors.length === 0,
    errors,
    warnings,
    event: errors.length === 0 ? event : null,
    guests: errors.length === 0 ? guests : [],
    eventIdForSubject: eventId,
    hostEmailForRejection: host && isValidEmail(host) ? host.toLowerCase() : null,
  });

  if (sheets.length === 0 || sheets.every((s) => s.rows.length === 0)) {
    err('FILE_EMPTY', null, null, 'The workbook has no data in any sheet.');
    return result(null, [], null, null);
  }

  const gSheet = sheets.find((s) => normName(s.name) === 'guests');
  const eSheet = sheets.find((s) => normName(s.name) === 'event');
  if (!gSheet) err('SHEET_MISSING', 'Guests', null, `Sheet "Guests" is missing. Found: ${sheets.map((s) => `"${s.name}"`).join(', ')}.`);
  if (!eSheet) err('SHEET_MISSING', 'Event', null, `Sheet "Event" is missing. Found: ${sheets.map((s) => `"${s.name}"`).join(', ')}.`);

  // ---------- Event sheet
  let event: ValidEvent | null = null;
  let eventIdForSubject: string | null = null;
  let hostForRejection: string | null = null;
  if (eSheet) {
    const name = eSheet.name;
    const header = eSheet.rows[0];
    if (!header) err('EVENT_ROW_MISSING', name, null, 'The Event sheet is empty (no header row and no data row).');
    else {
      const idx = columnIndex(header.cells, EVENT_COLS, name, header.rowNumber, err, warn);
      const data = eSheet.rows.slice(1).filter((r) => r.cells.some((c) => c.trim() !== ''));
      if (data.length === 0) err('EVENT_ROW_MISSING', name, null, 'The Event sheet has a header but no event row.');
      else if (idx) {
        if (data.length > 1) warn('MULTIPLE_EVENT_ROWS', name, data[1].rowNumber, `Found ${data.length} event rows; only the first (row ${data[0].rowNumber}) is used.`);
        const r = data[0];
        const v = (c: (typeof EVENT_COLS)[number]) => (r.cells[idx[c]] ?? '').trim();
        const eventId = v('event_id');
        const host = v('host_email');
        eventIdForSubject = eventId || null;
        hostForRejection = host || null;
        if (!eventId) err('EVENT_ID_MISSING', name, r.rowNumber, 'event_id is empty.');
        if (!host) err('HOST_EMAIL_MISSING', name, r.rowNumber, 'host_email is empty.');
        else if (!isValidEmail(host)) err('HOST_EMAIL_INVALID', name, r.rowNumber, `host_email "${host}" is not a valid email address.`);
        const capRaw = v('venue_capacity');
        const cap = parsePositive(capRaw);
        if (cap === null || !Number.isInteger(cap)) err('CAPACITY_INVALID', name, r.rowNumber, `venue_capacity "${capRaw}" must be a positive whole number.`);
        const gapRaw = v('reminder_gap_minutes');
        const gap = parsePositive(gapRaw);
        if (gap === null) err('REMINDER_GAP_INVALID', name, r.rowNumber, `reminder_gap_minutes "${gapRaw}" must be a positive number.`);
        const winRaw = v('rsvp_window_minutes');
        const win = parsePositive(winRaw);
        if (win === null) err('WINDOW_INVALID', name, r.rowNumber, `rsvp_window_minutes "${winRaw}" must be a positive number.`);
        if (win !== null && win > 120) warn('WINDOW_LONG', name, r.rowNumber, `RSVP window is ${win} minutes; the report will arrive later than the 2-hour target.`);
        if (win !== null && gap !== null && gap >= win) warn('NO_REMINDERS_FIT', name, r.rowNumber, `reminder_gap_minutes (${gap}) is not less than the window (${win}); no reminders will be sent.`);
        if (cap !== null && Number.isInteger(cap) && gap !== null && win !== null && eventId && host && isValidEmail(host))
          event = { eventId, eventName: v('event_name') || eventId, venueCapacity: cap, hostEmail: host.toLowerCase(), reminderGapMinutes: gap, rsvpWindowMinutes: win };
      }
    }
  }

  // ---------- Guests sheet
  const guests: ValidGuest[] = [];
  if (gSheet) {
    const name = gSheet.name;
    const header = gSheet.rows[0];
    if (!header) err('GUESTS_EMPTY', name, null, 'The Guests sheet is empty.');
    else {
      const idx = columnIndex(header.cells, GUEST_COLS, name, header.rowNumber, err, warn);
      const data = gSheet.rows.slice(1).filter((r) => r.cells.some((c) => c.trim() !== ''));
      if (data.length === 0) err('GUESTS_EMPTY', name, null, 'The guest list has no guests.');
      else if (data.length > MAX_GUESTS) err('TOO_MANY_GUESTS', name, null, `The guest list has ${data.length} guests; the maximum is ${MAX_GUESTS}.`);
      else if (idx) {
        const seenId = new Map<string, number>();
        const seenEmail = new Map<string, number>();
        data.forEach((r, i) => {
          const v = (c: (typeof GUEST_COLS)[number]) => (r.cells[idx[c]] ?? '').trim();
          const id = v('guest_id');
          const email = v('email');
          const gname = v('name');
          const vipRaw = v('vip').toLowerCase();
          let ok = true;
          if (!id) (err('GUEST_ID_MISSING', name, r.rowNumber, 'guest_id is empty.'), (ok = false));
          else if (seenId.has(id.toLowerCase())) (err('GUEST_ID_DUPLICATE', name, r.rowNumber, `guest_id "${id}" already used on row ${seenId.get(id.toLowerCase())}.`), (ok = false));
          else seenId.set(id.toLowerCase(), r.rowNumber);
          if (!email) (err('EMAIL_MISSING', name, r.rowNumber, `Guest ${id || '(no id)'} has no email.`), (ok = false));
          else if (!isValidEmail(email)) (err('EMAIL_INVALID', name, r.rowNumber, `"${email}" is not a valid email address.`), (ok = false));
          else if (seenEmail.has(email.toLowerCase())) (err('EMAIL_DUPLICATE', name, r.rowNumber, `Email "${email}" already used on row ${seenEmail.get(email.toLowerCase())}; replies could not be matched to one guest.`), (ok = false));
          else seenEmail.set(email.toLowerCase(), r.rowNumber);
          let vip = false;
          if (vipRaw === '') warn('VIP_BLANK', name, r.rowNumber, `vip is blank for ${id || 'this guest'}; treated as No.`);
          else if (VIP_YES.includes(vipRaw)) vip = true;
          else if (!VIP_NO.includes(vipRaw)) (err('VIP_INVALID', name, r.rowNumber, `vip value "${v('vip')}" not recognised. Use Yes or No.`), (ok = false));
          if (!gname) warn('NAME_MISSING', name, r.rowNumber, `Guest ${id || '(no id)'} has no name.`);
          if (ok) guests.push({ guestId: id, name: gname, email: email.toLowerCase(), vip, excelRow: r.rowNumber, rosterOrder: i });
        });
      }
    }
  }

  return result(event, guests, eventIdForSubject, hostForRejection);
}

function columnIndex<T extends string>(
  header: string[],
  required: readonly T[],
  sheet: string,
  row: number,
  err: (c: string, s: string, r: number | null, m: string) => void,
  warn: (c: string, s: string, r: number | null, m: string) => void,
): Record<T, number> | null {
  const norm = header.map(normName);
  const idx = {} as Record<T, number>;
  let missing = false;
  for (const col of required) {
    const i = norm.indexOf(normName(col));
    if (i < 0) {
      err('COLUMN_MISSING', sheet, row, `Required column "${col}" is missing.`);
      missing = true;
    } else idx[col] = i;
  }
  const extra = header.filter((h, i) => h.trim() !== '' && !required.map((c) => normName(c)).includes(norm[i]));
  if (extra.length) warn('EXTRA_COLUMNS', sheet, row, `Extra column${extra.length > 1 ? 's' : ''} ignored: ${extra.map((x) => `"${x}"`).join(', ')}.`);
  return missing ? null : idx;
}
