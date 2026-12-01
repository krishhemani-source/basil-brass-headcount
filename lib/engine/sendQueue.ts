// D-95..D-98: insert the row first (unique key), then send, then mark sent.
import { randomBytes } from 'node:crypto';
import { clarifyEmail, escalationEmail, inviteEmail, reminderEmail, reportEmailSubject, waitlistEmail, type Email } from '../core/templates';
import type { PlannedSend } from '../core/types';
import type { Db } from '../db/pool';
import { ledger, type LoadedGuest, type RunRow } from '../db/repo';
import { renderEmailHtml } from '../email/html';
import type { EmailSender } from '../email/sender';

export const MAX_ATTEMPTS = 3;

export function messageIdDomain(): string {
  return process.env.MESSAGE_ID_DOMAIN || 'basilbrass.app';
}

/** D-97: we create the Message-ID before sending, so it is stored even if the send crashes. */
export function makeMessageId(runId: string, target: string, kind: string, seq: number): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9-]/g, '_');
  return `<bb.${runId.slice(0, 8)}.${safe(target)}.${kind}.${seq}.${randomBytes(4).toString('hex')}@${messageIdDomain()}>`;
}

export function auditUrl(baseUrl: string, runId: string) {
  return `${baseUrl.replace(/\/$/, '')}/runs/${runId}/audit`;
}

export function compose(run: RunRow, s: PlannedSend, guest: LoadedGuest | undefined, ctx: { baseUrl: string; reportText?: string }): { to: string; email: Email } {
  const closeAt = new Date(run.close_at).getTime();
  const name = guest?.name ?? '';
  switch (s.kind) {
    case 'invite':
      return { to: guest!.email, email: inviteEmail(run.event_id, run.event_name, name, closeAt) };
    case 'reminder':
      return { to: guest!.email, email: reminderEmail(run.event_id, run.event_name, name, s.seq, closeAt) };
    case 'clarify':
      return { to: guest!.email, email: clarifyEmail(run.event_id, run.event_name, name, s.ask ?? 'attendance', closeAt) };
    case 'waitlist':
      return { to: guest!.email, email: waitlistEmail(run.event_id, run.event_name, name) };
    case 'escalation':
      return { to: run.host_email, email: escalationEmail(run.event_id, run.event_name, s.target, name, guest?.email ?? '', auditUrl(ctx.baseUrl, run.id)) };
    case 'report':
      return { to: run.host_email, email: { subject: reportEmailSubject(run.event_id), text: ctx.reportText ?? '' } };
  }
}

export interface SendSummary {
  sent: number;
  skipped_existing: number;
  failed: number;
  suppressed: number;
  stopped_for_time: number;
}

/**
 * Inserts each planned send under its unique key and sends the new ones.
 * Already-existing keys are skipped silently: that is the double-send guard.
 */
export async function queueAndSend(
  db: Db,
  sender: EmailSender,
  run: RunRow,
  planned: PlannedSend[],
  guests: LoadedGuest[],
  ctx: { baseUrl: string; deadline: number; virtualNow?: number | null; reportText?: string; suppress?: PlannedSend[] },
): Promise<SendSummary> {
  const byId = new Map(guests.map((g) => [g.guestId, g]));
  const sum: SendSummary = { sent: 0, skipped_existing: 0, failed: 0, suppressed: 0, stopped_for_time: 0 };
  const vAt = ctx.virtualNow ? new Date(ctx.virtualNow) : null;

  for (const s of ctx.suppress ?? []) {
    const g = byId.get(s.target);
    const { to, email } = compose(run, s, g, ctx);
    const rows = await db.query(
      `INSERT INTO outbound (run_id, target, kind, seq, to_email, subject, body, message_id, provider, status, virtual_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'suppressed',$10) ON CONFLICT ON CONSTRAINT outbound_send_key DO NOTHING RETURNING id`,
      [run.id, s.target, s.kind, s.seq, to, email.subject, email.text, makeMessageId(run.id, s.target, s.kind, s.seq), sender.name, vAt],
    );
    if (rows.length) {
      sum.suppressed++;
      await ledger(db, { runId: run.id, guestId: s.target, kind: 'email_suppressed', reason: s.reason, virtualAt: ctx.virtualNow });
    }
  }

  for (let i = 0; i < planned.length; i++) {
    if (Date.now() > ctx.deadline) {
      sum.stopped_for_time = planned.length - i;
      break;
    }
    const s = planned[i];
    const g = byId.get(s.target);
    if (s.target !== 'HOST' && !g && s.kind !== 'escalation') continue;
    const { to, email } = compose(run, s, g, ctx);
    const messageId = makeMessageId(run.id, s.target, s.kind, s.seq);
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO outbound (run_id, target, kind, seq, to_email, subject, body, message_id, provider, status, attempts, virtual_at, last_attempt_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'sending',1,$10,now()) ON CONFLICT ON CONSTRAINT outbound_send_key DO NOTHING RETURNING id`,
      [run.id, s.target, s.kind, s.seq, to, email.subject, email.text, messageId, sender.name, vAt],
    );
    if (inserted.length === 0) {
      sum.skipped_existing++;
      continue;
    }
    const id = inserted[0].id;
    const ok = await deliver(db, sender, run, id, { to, subject: email.subject, text: email.text, messageId }, s, ctx.virtualNow ?? null);
    if (ok) sum.sent++;
    else sum.failed++;
  }
  return sum;
}

export async function deliver(
  db: Db,
  sender: EmailSender,
  run: RunRow,
  outboundId: string,
  m: { to: string; subject: string; text: string; messageId: string },
  s: { kind: string; target: string; seq: number; reason: string },
  virtualNow: number | null,
): Promise<boolean> {
  try {
    const forHost = s.kind === 'report' || s.kind === 'escalation';
    const html = renderEmailHtml(m.subject, m.text, { monospace: s.kind === 'report', forHost });
    await sender.send({ ...m, html, headers: { 'X-BB-Run': run.id, 'X-BB-Kind': s.kind } });
    await db.query(`UPDATE outbound SET status='sent', sent_at=now(), last_error=NULL WHERE id=$1`, [outboundId]);
    await ledger(db, {
      runId: run.id,
      guestId: s.target === 'HOST' ? null : s.target,
      kind: 'email_sent',
      reason: `${s.kind}${s.kind === 'reminder' ? ` ${s.seq}` : ''} → ${m.to} via ${sender.name}: ${s.reason}`,
      data: { outbound_id: outboundId, message_id: m.messageId, subject: m.subject },
      virtualAt: virtualNow,
    });
    return true;
  } catch (e) {
    const msg = (e as Error).message?.slice(0, 500) ?? 'unknown error';
    await db.query(`UPDATE outbound SET status='failed', last_error=$2 WHERE id=$1`, [outboundId, msg]);
    await ledger(db, { runId: run.id, guestId: s.target === 'HOST' ? null : s.target, kind: 'email_failed', reason: `${s.kind} → ${m.to} failed: ${msg}`, data: { outbound_id: outboundId }, virtualAt: virtualNow });
    return false;
  }
}
