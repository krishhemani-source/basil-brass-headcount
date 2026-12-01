export type Headers = Record<string, string | string[] | undefined>;

function h(headers: Headers, name: string): string {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  const v = key ? headers[key] : undefined;
  return (Array.isArray(v) ? v.join(' ') : v ?? '').toLowerCase().trim();
}

/** D-55: out-of-office and other automatic replies are not RSVP replies. */
export function isAutoReply(headers: Headers, subject: string, body: string): boolean {
  const auto = h(headers, 'auto-submitted');
  if (auto && auto !== 'no') return true;
  if (h(headers, 'x-autoreply') || h(headers, 'x-autorespond') || h(headers, 'x-auto-response-suppress').includes('all')) return true;
  const prec = h(headers, 'precedence');
  if (prec === 'auto_reply' || prec === 'auto-reply') return true;
  const re = /^\s*(automatic reply|auto(matic)?[- ]?reply|auto:|out of (the )?office|ooo\b|away from (the )?office)/i;
  if (re.test(subject.replace(/^\s*(re|fwd?):\s*/i, ''))) return true;
  if (/^\s*(this is an automatic reply|i am (currently )?out of (the )?office|i'm (currently )?out of (the )?office)/i.test(body)) return true;
  return false;
}

/** D-56: delivery failure notices. */
export function isBounce(headers: Headers, fromEmail: string): boolean {
  const from = fromEmail.toLowerCase();
  if (/^(mailer-daemon|postmaster)@/.test(from)) return true;
  if (h(headers, 'content-type').includes('multipart/report')) return true;
  return false;
}
