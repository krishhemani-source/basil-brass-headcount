// Inbound email: store once, decide what it is, match it to a run + guest (D-55..D-62).
// Nothing here calls the AI; replies are stored as 'pending' and parsed by the tick.
import { isAutoReply, isBounce } from '../core/autoReply';
import { cleanReply, htmlToText } from '../core/replyCleaner';
import type { Db } from '../db/pool';
import { ledger } from '../db/repo';

export interface InboundMsg {
  source: 'imap' | 'sandbox';
  mailbox: string;
  uidvalidity: number;
  uid: number;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  fromEmail: string;
  subject: string;
  receivedAt: number; // D-40: server-received time (IMAP INTERNALDATE)
  headers: Record<string, string>;
  text: string | null;
  html: string | null;
}

export type Disposition =
  | 'reply' // a human reply from a guest, before close → parsed
  | 'auto_reply' // D-55
  | 'bounce' // D-56
  | 'own_email' // D-57
  | 'host_thread' // someone replied to an escalation/report: logged only
  | 'wrong_sender' // D-59
  | 'not_on_roster' // D-60
  | 'after_close' // D-60
  | 'duplicate';

/** Headers we keep (the rest are noise). */
export const KEEP_HEADERS = ['auto-submitted', 'x-autoreply', 'x-autorespond', 'x-auto-response-suppress', 'precedence', 'content-type', 'x-bb-run', 'x-bb-kind', 'date'];

const ids = (s: string | null | undefined): string[] => (s ? s.match(/<[^<>\s]+>/g) ?? [] : []);

interface Match {
  runId: string;
  guestId: string | null;
  method: string;
  target?: string;
}

/** Store one message (idempotent on mailbox+uidvalidity+uid) and classify it. */
export async function ingestMessage(db: Db, m: InboundMsg): Promise<{ id: string | null; disposition: Disposition; runId: string | null; guestId: string | null }> {
  const from = m.fromEmail.trim().toLowerCase();
  const raw = m.text ?? (m.html ? htmlToText(m.html) : '');
  const clean = cleanReply(raw);

  let disposition: Disposition;
  let match: Match | null = null;

  const ownIds = [m.messageId].filter(Boolean) as string[];
  const own = (m.headers['x-bb-run'] ?? '') !== '' || (m.headers['x-bb-kind'] ?? '') !== '' || (ownIds.length > 0 && (await db.query('SELECT 1 FROM outbound WHERE message_id = ANY($1) LIMIT 1', [ownIds])).length > 0);

  if (own) disposition = 'own_email';
  else if (isBounce(m.headers, from)) disposition = 'bounce';
  else {
    match = await matchRun(db, m, from);
    if (!match) disposition = 'not_on_roster';
    else if (match.target === 'HOST') disposition = 'host_thread';
    else if (!match.guestId) disposition = 'wrong_sender';
    else {
      const [r] = await db.query<{ close_at: Date; state: string }>('SELECT close_at, state FROM runs WHERE id=$1', [match.runId]);
      if (r.state === 'closed' || r.state === 'closing' || m.receivedAt >= new Date(r.close_at).getTime()) disposition = 'after_close';
      else if (isAutoReply(m.headers, m.subject, raw)) disposition = 'auto_reply';
      else disposition = 'reply';
    }
  }

  // D-129: the inbox may be someone's personal Gmail. Mail that has nothing to do with an
  // event is recorded only as "seen" (mailbox + UID, so it is never read twice):
  // no sender, subject, headers or text are stored.
  const related = match !== null;
  const keep = <T,>(v: T): T | null => (related ? v : null);
  const rows = await db.query<{ id: string }>(
    `INSERT INTO inbound (source, mailbox, uidvalidity, uid, message_id, in_reply_to, references_ids, from_email, subject, received_at, headers, raw_text, clean_text, run_id, guest_id, match_method, disposition, parse_status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     ON CONFLICT ON CONSTRAINT inbound_uid_uq DO NOTHING RETURNING id`,
    [
      m.source, m.mailbox, m.uidvalidity, m.uid, keep(m.messageId), keep(m.inReplyTo), related ? m.references : [], keep(from), keep(m.subject.slice(0, 500)), new Date(m.receivedAt),
      related ? JSON.stringify(m.headers) : '{}', keep(raw.slice(0, 20_000)), keep(clean.slice(0, 5_000)), match?.runId ?? null, match?.guestId ?? null, match?.method ?? null,
      disposition, disposition === 'reply' ? 'pending' : 'not_needed',
    ],
  );
  if (rows.length === 0) return { id: null, disposition: 'duplicate', runId: null, guestId: null };
  const id = rows[0].id;

  // D-04: every inbound email is in the ledger. Unmatched mail has no run, so run_id is null.
  const who = match?.guestId ?? (match?.target === 'HOST' ? 'host' : from);
  const reasons: Record<Disposition, string> = {
    reply: `reply from ${who} received (${match?.method}); waiting to be read`,
    auto_reply: `automatic reply from ${who} ignored (D-55); reminders continue`,
    bounce: `bounce/delivery notice ignored (D-56)`,
    own_email: `our own email seen in the inbox; ignored (D-57)`,
    host_thread: `reply in a host thread (escalation/report) logged; not an RSVP`,
    wrong_sender: `reply in ${match?.target ?? 'a guest'}'s thread came from ${from}, not the guest's address; ignored (D-59)`,
    not_on_roster: `an email unrelated to any event was skipped; nothing about it was stored (D-60, D-129)`,
    after_close: `reply from ${who} arrived after the RSVP window closed; ignored (D-60)`,
    duplicate: '',
  };
  await ledger(db, {
    runId: match?.runId ?? null,
    guestId: match?.guestId ?? null,
    kind: disposition === 'reply' ? 'email_received' : `inbound_${disposition}`,
    reason: reasons[disposition],
    data: related ? { inbound_id: id, subject: m.subject.slice(0, 200), received_at: new Date(m.receivedAt).toISOString() } : { inbound_id: id },
  });
  return { id, disposition, runId: match?.runId ?? null, guestId: match?.guestId ?? null };
}

/** D-58/D-59: thread headers first, then sender address + most recent open real run. */
async function matchRun(db: Db, m: InboundMsg, from: string): Promise<Match | null> {
  const thread = [...ids(m.inReplyTo), ...m.references.flatMap((r) => ids(r))];
  if (thread.length) {
    const hit = await db.query<{ run_id: string; target: string; email: string | null; mode: string }>(
      `SELECT o.run_id, o.target, g.email, r.mode FROM outbound o
         JOIN runs r ON r.id = o.run_id
         LEFT JOIN guests g ON g.run_id = o.run_id AND g.guest_id = o.target
       WHERE o.message_id = ANY($1) ORDER BY o.id DESC LIMIT 1`,
      [thread],
    );
    if (hit.length && hit[0].mode === 'real') {
      const h = hit[0];
      if (h.target === 'HOST') return { runId: h.run_id, guestId: null, method: 'thread', target: 'HOST' };
      const same = (h.email ?? '').toLowerCase() === from;
      return { runId: h.run_id, guestId: same ? h.target : null, method: 'thread', target: h.target };
    }
  }
  const byAddr = await db.query<{ run_id: string; guest_id: string }>(
    `SELECT g.run_id, g.guest_id FROM guests g JOIN runs r ON r.id = g.run_id
     WHERE lower(g.email) = $1 AND r.mode = 'real' AND r.state IN ('sending_invites','open')
     ORDER BY r.t0 DESC LIMIT 1`,
    [from],
  );
  if (byAddr.length) return { runId: byAddr[0].run_id, guestId: byAddr[0].guest_id, method: 'sender_address' };
  // A reply to a closed run by address alone: still record it against that run as after_close.
  const closed = await db.query<{ run_id: string; guest_id: string }>(
    `SELECT g.run_id, g.guest_id FROM guests g JOIN runs r ON r.id = g.run_id
     WHERE lower(g.email) = $1 AND r.mode = 'real' ORDER BY r.t0 DESC LIMIT 1`,
    [from],
  );
  if (closed.length) return { runId: closed[0].run_id, guestId: closed[0].guest_id, method: 'sender_address' };
  return null;
}
