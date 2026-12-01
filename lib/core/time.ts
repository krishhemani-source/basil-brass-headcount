// IST is UTC+05:30 all year (no daylight saving), so a fixed offset is exact.
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

const pad = (n: number) => String(n).padStart(2, '0');

/** "14:32" in IST */
export function istTime(ms: number): string {
  const d = new Date(ms + IST_OFFSET_MS);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** "29 Nov 2026, 14:32 IST" */
export function istDateTime(ms: number): string {
  const d = new Date(ms + IST_OFFSET_MS);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${istTime(ms)} IST`;
}

export const MINUTE = 60_000;
