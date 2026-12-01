// EmailSender interface (brief: Gmail default, Resend behind EMAIL_PROVIDER).
// Providers:
//   gmail  — Gmail SMTP via nodemailer with an app password (GMAIL_USER + GMAIL_APP_PASSWORD)
//   resend — Resend HTTP API (RESEND_API_KEY + RESEND_FROM). Sending only; replies are
//            still read from the Gmail inbox over IMAP.
//   log    — DEV ONLY: records the email in the outbound table but sends nothing
// Sandbox runs always use the in-app outbox, whatever EMAIL_PROVIDER says (D-108).

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  messageId: string; // we generate it (D-97), angle brackets included
  inReplyTo?: string;
  references?: string[];
  headers?: Record<string, string>;
}

export interface EmailSender {
  readonly name: string;
  send(m: OutgoingEmail): Promise<void>;
  verify(): Promise<{ ok: boolean; detail: string }>;
}

export class EmailConfigError extends Error {}

const logSender: EmailSender = {
  name: 'log',
  async send() {
    /* intentionally nothing: the outbound row is the record */
  },
  async verify() {
    return { ok: true, detail: 'EMAIL_PROVIDER=log: emails are recorded but NOT sent (development only)' };
  },
};

const outboxSender: EmailSender = {
  name: 'outbox',
  async send() {
    /* sandbox: the outbound row is the in-app outbox */
  },
  async verify() {
    return { ok: true, detail: 'sandbox outbox' };
  },
};

export function providerName(): string {
  return (process.env.EMAIL_PROVIDER || 'gmail').toLowerCase();
}

export const FROM_NAME = 'Basil & Brass';

export function gmailCreds(): { user: string; pass: string } {
  const user = (process.env.GMAIL_USER ?? '').trim();
  const pass = (process.env.GMAIL_APP_PASSWORD ?? '').replace(/\s+/g, ''); // Google shows it in groups of 4
  if (!user || !pass) throw new EmailConfigError('GMAIL_USER and GMAIL_APP_PASSWORD must both be set.');
  return { user, pass };
}

let gmail: EmailSender | null = null;

async function gmailSender(): Promise<EmailSender> {
  const { user, pass } = gmailCreds();
  if (gmail) return gmail;
  const nodemailer = (await import('nodemailer')).default;
  const transport = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  gmail = {
    name: 'gmail',
    async send(m) {
      await transport.sendMail({
        from: { name: FROM_NAME, address: user },
        to: m.to,
        subject: m.subject,
        text: m.text,
        html: m.html,
        messageId: m.messageId,
        inReplyTo: m.inReplyTo,
        references: m.references,
        headers: m.headers,
      });
    },
    async verify() {
      try {
        await transport.verify();
        return { ok: true, detail: `Gmail SMTP login OK as ${user}` };
      } catch (e) {
        return { ok: false, detail: `Gmail SMTP login failed: ${(e as Error).message.split('\n')[0]}` };
      }
    },
  };
  return gmail;
}

function resendSender(): EmailSender {
  const key = process.env.RESEND_API_KEY ?? '';
  const from = process.env.RESEND_FROM ?? '';
  if (!key || !from) throw new EmailConfigError('EMAIL_PROVIDER=resend needs RESEND_API_KEY and RESEND_FROM.');
  const replyTo = process.env.GMAIL_USER || undefined; // replies come back to the Gmail inbox we read
  return {
    name: 'resend',
    async send(m) {
      const headers: Record<string, string> = { ...(m.headers ?? {}), 'Message-ID': m.messageId };
      if (m.inReplyTo) headers['In-Reply-To'] = m.inReplyTo;
      if (m.references?.length) headers['References'] = m.references.join(' ');
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: from.includes('<') ? from : `${FROM_NAME} <${from}>`, to: [m.to], subject: m.subject, text: m.text, html: m.html, reply_to: replyTo, headers }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 300)}`);
    },
    async verify() {
      const r = await fetch('https://api.resend.com/domains', { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) }).catch((e) => e as Error);
      if (r instanceof Error) return { ok: false, detail: `Resend unreachable: ${r.message}` };
      return r.ok || r.status === 401 ? { ok: r.ok, detail: r.ok ? 'Resend API key accepted' : 'Resend API key rejected' } : { ok: true, detail: `Resend reachable (status ${r.status})` };
    },
  };
}

/** For tests: replace what getSender('real') returns. */
let override: EmailSender | null = null;
export function setSenderOverride(s: EmailSender | null) {
  override = s;
}

export async function getSender(mode: 'real' | 'sandbox'): Promise<EmailSender> {
  if (mode === 'sandbox') return outboxSender;
  if (override) return override;
  const p = providerName();
  if (p === 'log') return logSender;
  if (p === 'gmail') return gmailSender();
  if (p === 'resend') return resendSender();
  throw new EmailConfigError(`Unknown EMAIL_PROVIDER "${p}". Use gmail, resend or log.`);
}
