/** D-61: keep only what the guest newly wrote. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

const CUT_MARKERS: RegExp[] = [
  /^\s*On .{0,200}wrote:\s*$/im, // Gmail / Apple Mail
  /^\s*On .{0,200}\n.{0,200}wrote:\s*$/im, // wrapped over two lines
  /^\s*-{2,}\s*Original Message\s*-{2,}/im,
  /^\s*-{2,}\s*Forwarded message\s*-{2,}/im,
  /^\s*From:\s.+\n(.*\n){0,3}?\s*(Sent|Date):\s/im, // Outlook header block
  /^\s*_{10,}\s*$/m, // Outlook separator line
  /^-- ?$/m, // signature delimiter
  /^\s*Sent from my (iPhone|iPad|Android|Samsung|mobile|BlackBerry).*$/im,
  /^\s*Get Outlook for (iOS|Android).*$/im,
];

export function cleanReply(text: string): string {
  let s = (text ?? '').replace(/\r\n?/g, '\n');
  let cut = s.length;
  for (const re of CUT_MARKERS) {
    const m = re.exec(s);
    if (m && m.index < cut) cut = m.index;
  }
  s = s.slice(0, cut);
  s = s
    .split('\n')
    .filter((l) => !/^\s*>/.test(l))
    .join('\n');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}
