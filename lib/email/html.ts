// Turns our plain-text emails into a clean, branded HTML version (sent alongside the text).
// The plain text stays the source of truth: it is what we store, and what mail apps fall back to.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const link = (s: string) => s.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#2F5D46;">$1</a>');

const C = { page: '#F4EFE6', card: '#FFFDF8', ink: '#22302A', soft: '#5E6B63', basil: '#2F5D46', brass: '#B08D57', line: '#E6DDCC' };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SERIF = "Georgia,'Times New Roman',serif";

export function renderEmailHtml(subject: string, text: string, opts: { monospace?: boolean; forHost?: boolean } = {}): string {
  const title = subject.replace(/^\[[^\]]*\]\s*/, '');
  let body: string;
  if (opts.monospace) {
    body = `<pre style="margin:0;font:13px/1.6 ui-monospace,Menlo,Consolas,monospace;color:${C.ink};white-space:pre-wrap;">${link(esc(text))}</pre>`;
  } else {
    const blocks = text.trim().split(/\n{2,}/);
    body = blocks
      .map((b, i) => {
        const lines = b.split('\n');
        const isItem = (l: string) => /^\s*([-•]|\d+\.)\s+/.test(l);
        const firstItem = lines.findIndex(isItem);
        if (firstItem >= 0 && lines.slice(firstItem).every(isItem)) {
          const lead = lines.slice(0, firstItem);
          const list = `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;">${lines
            .slice(firstItem)
            .map((l) => `<tr><td style="vertical-align:top;padding:4px 12px 4px 2px;color:${C.brass};font-size:11px;line-height:22px;">&#9670;</td><td style="padding:4px 0;font:15px/1.55 ${FONT};color:${C.ink};">${link(esc(l.replace(/^\s*([-•]|\d+\.)\s+/, '')))}</td></tr>`)
            .join('')}</table>`;
          return (lead.length ? `<p style="margin:0 0 6px;font:15px/1.6 ${FONT};color:${C.ink};">${lead.map((l) => link(esc(l))).join('<br>')}</p>` : '') + list;
        }
        const isSign = i === blocks.length - 1 && /^(warmly|warm regards|regards|thanks)/i.test(lines[0]);
        if (isSign) return `<p style="margin:26px 0 0;font:15px/1.55 ${FONT};color:${C.soft};">${lines.map(esc).join('<br>')}</p>`;
        const isExample = /^something like/i.test(lines[0]);
        if (isExample)
          return `<p style="margin:0 0 18px;padding:12px 16px;border-left:3px solid ${C.brass};background:#FAF5EA;font:italic 15px/1.55 ${SERIF};color:${C.ink};">${lines.map(esc).join('<br>')}</p>`;
        return `<p style="margin:0 0 16px;font:15px/1.6 ${FONT};color:${C.ink};">${lines.map((l) => link(esc(l))).join('<br>')}</p>`;
      })
      .join('');
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${C.page};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page};"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
<tr><td style="padding:0 4px 18px;font:600 13px/1 ${FONT};letter-spacing:.18em;text-transform:uppercase;color:${C.basil};">Basil <span style="color:${C.brass};">&amp;</span> Brass</td></tr>
<tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:14px;padding:34px 34px 30px;">
<h1 style="margin:0 0 22px;font:400 26px/1.25 ${SERIF};color:${C.ink};">${esc(title)}</h1>
${body}
</td></tr>
<tr><td style="padding:18px 4px 0;font:12px/1.5 ${FONT};color:${C.soft};">${opts.forHost ? 'Sent by Basil &amp; Brass Headcount.' : 'Simply reply to this email, no links or forms needed. Reply &ldquo;stop&rdquo; and we won&rsquo;t email you again.'}</td></tr>
</table></td></tr></table></body></html>`;
}
