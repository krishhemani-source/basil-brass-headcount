// Validates an .xlsx exactly like the upload does, without creating a run or sending email.
// Run: npx tsx scripts/check-file.ts path/to/file.xlsx
import { readFileSync } from 'node:fs';
import { readWorkbook } from '../lib/excel/readWorkbook';
import { checkFile, validateSheets } from '../lib/core/validator';

const f = process.argv[2];
const bytes = new Uint8Array(readFileSync(f));
const pre = checkFile({ filename: f, bytes });
if (pre.length) { console.log(pre); process.exit(1); }
readWorkbook(bytes).then((wb) => {
  if ('error' in wb) { console.log(wb.error); process.exit(1); }
  const v = validateSheets(wb.sheets);
  console.log(`errors: ${v.errors.length ? v.errors.map((e) => e.code).join(', ') : 'none'}; warnings: ${v.warnings.length ? v.warnings.map((w) => w.code).join(', ') : 'none'}; guests: ${v.guests?.length ?? 0}`);
});
