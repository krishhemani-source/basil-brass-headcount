// Checks that the Gmail address + app password in .env.local can log in (SMTP send + IMAP read).
// Sends nothing. Run: npm run email:check
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';

async function main() {
  const user = process.env.GMAIL_USER ?? '';
  const pass = (process.env.GMAIL_APP_PASSWORD ?? '').replace(/\s+/g, '');
  if (!user || !pass) { console.log('GMAIL_USER or GMAIL_APP_PASSWORD is empty in .env.local'); process.exit(1); }
  try {
    await nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } }).verify();
    console.log('SMTP (sending): OK');
  } catch (e) { console.log('SMTP (sending): FAILED -', (e as Error).message.split('\n')[0]); }
  const imap = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user, pass }, logger: false });
  try {
    await imap.connect();
    const box = await imap.mailboxOpen('INBOX', { readOnly: true });
    console.log(`IMAP (reading): OK - inbox has ${box.exists} messages`);
    await imap.logout();
  } catch (e) { console.log('IMAP (reading): FAILED -', (e as Error).message.split('\n')[0], (e as { responseText?: string }).responseText ?? ''); }
}
main();
