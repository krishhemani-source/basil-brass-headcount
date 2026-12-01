// Gmail IMAP reader (imapflow + mailparser).
// D-62: progress is tracked by UID per mailbox, never by the "read" flag.
// We read INBOX and Gmail's Spam folder (first replies to a new sender often land in Spam).
import type { Db } from '../db/pool';
import { ledger } from '../db/repo';
import { KEEP_HEADERS, type InboundMsg } from '../engine/inbound';
import { gmailCreds } from './sender';

export const MAX_PER_TICK = 40; // per mailbox; the rest is picked up next tick

export interface ReadResult {
  mailboxes: { mailbox: string; fetched: number; error?: string }[];
}

export async function readGmail(db: Db, ingest: (m: InboundMsg) => Promise<unknown>, deadline: number): Promise<ReadResult> {
  const { user, pass } = gmailCreds();
  const { ImapFlow } = await import('imapflow');
  const { simpleParser } = await import('mailparser');
  const client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user, pass }, logger: false, socketTimeout: 30_000 });
  const out: ReadResult = { mailboxes: [] };
  await client.connect();
  try {
    // D-129: only look at mail while some real event is still accepting replies.
    const [live] = await db.query<{ t0: Date | null }>(`SELECT min(t0) AS t0 FROM runs WHERE mode='real' AND state IN ('sending_invites','open') AND close_at > now() - interval '1 hour'`); // grace: replies sent just before close are still read
    const list = await client.list();
    const spam = list.find((b) => b.specialUse === '\\Junk')?.path;
    for (const mailbox of ['INBOX', ...(spam ? [spam] : [])]) {
      if (Date.now() > deadline) break;
      const res = { mailbox, fetched: 0 } as ReadResult['mailboxes'][number];
      out.mailboxes.push(res);
      try {
        const lock = await client.getMailboxLock(mailbox, { readOnly: true });
        try {
          const box = client.mailbox;
          if (!box) continue;
          const uidvalidity = Number(box.uidValidity);
          const [st] = await db.query<{ uidvalidity: string; last_uid: string }>('SELECT uidvalidity, last_uid FROM imap_state WHERE mailbox=$1', [mailbox]);
          let uids: number[];
          if (!live?.t0) {
            // No event is waiting for replies: just remember where the inbox is now, read nothing.
            await db.query(
              `INSERT INTO imap_state (mailbox, uidvalidity, last_uid) VALUES ($1,$2,$3)
               ON CONFLICT (mailbox) DO UPDATE SET uidvalidity=EXCLUDED.uidvalidity, last_uid=EXCLUDED.last_uid`,
              [mailbox, uidvalidity, Math.max(0, Number(box.uidNext) - 1)],
            );
            continue;
          }
          if (!st || Number(st.uidvalidity) !== uidvalidity) {
            // First read (or Gmail reset the mailbox): nothing older than the oldest live event.
            const found = await client.search({ since: new Date(live.t0) }, { uid: true });
            uids = (found || []).map(Number);
          } else {
            const last = Number(st.last_uid);
            const found = await client.search({ uid: `${last + 1}:*` }, { uid: true });
            uids = (found || []).map(Number).filter((u) => u > last); // "N:*" always returns the newest message
          }
          uids.sort((a, b) => a - b);
          uids = uids.slice(0, MAX_PER_TICK);
          let lastDone = st && Number(st.uidvalidity) === uidvalidity ? Number(st.last_uid) : 0;
          for (const uid of uids) {
            if (Date.now() > deadline) break;
            let parsed: InboundMsg;
            try {
              const msg = await client.fetchOne(String(uid), { source: true, internalDate: true, uid: true }, { uid: true });
              if (!msg || !msg.source) throw new Error('empty message');
              const p = await simpleParser(msg.source);
              const headers: Record<string, string> = {};
              for (const k of KEEP_HEADERS) {
                const v = p.headers.get(k);
                if (v !== undefined && v !== null) headers[k] = typeof v === 'string' ? v : typeof v === 'object' && 'value' in (v as object) ? String((v as { value: unknown }).value) : String(v);
              }
              const refs = Array.isArray(p.references) ? p.references : p.references ? [p.references] : [];
              const internal = msg.internalDate ? new Date(msg.internalDate).getTime() : (p.date?.getTime() ?? Date.now());
              parsed = {
                source: 'imap',
                mailbox,
                uidvalidity,
                uid,
                messageId: p.messageId ?? null,
                inReplyTo: p.inReplyTo ?? null,
                references: refs,
                fromEmail: p.from?.value?.[0]?.address ?? '',
                subject: p.subject ?? '',
                receivedAt: internal,
                headers,
                text: p.text ?? null,
                html: typeof p.html === 'string' ? p.html : null,
              };
            } catch (e) {
              // One unreadable message must not block the mailbox forever: log it and move on.
              await ledger(db, { runId: null, kind: 'imap_error', reason: `message uid ${uid} in ${mailbox} could not be read: ${(e as Error).message.slice(0, 150)}` });
              lastDone = Math.max(lastDone, uid);
              continue;
            }
            await ingest(parsed); // a DB error here stops this mailbox; nothing is skipped (resumes next tick)
            res.fetched++;
            lastDone = Math.max(lastDone, uid);
          }
          await db.query(
            `INSERT INTO imap_state (mailbox, uidvalidity, last_uid) VALUES ($1,$2,$3)
             ON CONFLICT (mailbox) DO UPDATE SET uidvalidity=EXCLUDED.uidvalidity, last_uid=GREATEST(CASE WHEN imap_state.uidvalidity=EXCLUDED.uidvalidity THEN imap_state.last_uid ELSE 0 END, EXCLUDED.last_uid)`,
            [mailbox, uidvalidity, lastDone],
          );
        } finally {
          lock.release();
        }
      } catch (e) {
        res.error = (e as Error).message.slice(0, 200);
        await ledger(db, { runId: null, kind: 'imap_error', reason: `reading ${mailbox} failed: ${res.error}` });
      }
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return out;
}

export async function verifyImap(): Promise<{ ok: boolean; detail: string }> {
  try {
    const { user, pass } = gmailCreds();
    const { ImapFlow } = await import('imapflow');
    const c = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user, pass }, logger: false, socketTimeout: 15_000 });
    await c.connect();
    await c.logout();
    return { ok: true, detail: `Gmail IMAP login OK as ${user}` };
  } catch (e) {
    return { ok: false, detail: `Gmail IMAP login failed: ${(e as Error).message.split('\n')[0]}` };
  }
}
