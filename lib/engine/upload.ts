// POST /api/events logic, kept outside the route file so tests can call it directly.
import { renderEmailHtml } from '../email/html';
import { seedSimReplies } from './sandbox';
import { randomUUID } from 'node:crypto';
import { nextActions } from '../core/scheduler';
import { rejectionEmail } from '../core/templates';
import { checkFile, validateSheets, type Issue } from '../core/validator';
import type { Db } from '../db/pool';
import { getRun, insertGuests, insertRejection, insertRun, ledger, loadGuests, runInfo } from '../db/repo';
import { EmailConfigError, getSender } from '../email/sender';
import { readWorkbook } from '../excel/readWorkbook';
import { makeMessageId, queueAndSend } from './sendQueue';

export interface UploadInput {
  file: { filename: string; bytes: Uint8Array } | null;
  mode: 'real' | 'sandbox';
  sandboxSpeed?: number | null;
  baseUrl: string;
  now?: number;
}
export interface HttpResult {
  status: number;
  body: Record<string, unknown>;
}

export const INVITE_TIME_BUDGET_MS = 40_000; // D-100

export async function handleUpload(getDb: () => Promise<Db>, input: UploadInput): Promise<HttpResult> {
  const filename = input.file?.filename ?? '';

  // ---------- 1. validate (pure; never touches DB or email)
  let errors: Issue[] = checkFile(input.file);
  let warnings: Issue[] = [];
  let eventId: string | null = null;
  let hostEmail: string | null = null;
  let validated: ReturnType<typeof validateSheets> | null = null;
  if (errors.length === 0) {
    const wb = await readWorkbook(input.file!.bytes);
    if ('error' in wb) errors = [wb.error];
    else {
      validated = validateSheets(wb.sheets);
      errors = validated.errors;
      warnings = validated.warnings;
      eventId = validated.eventIdForSubject;
      hostEmail = validated.hostEmailForRejection;
    }
  }
  if (errors.length > 0 || !validated?.event) return reject(getDb, { errors, warnings, eventId, hostEmail, filename, mode: input.mode });

  // ---------- 2. rate limit (public app, no login: protects the Gmail account)
  const db = await getDb();
  const limit = Number(process.env.UPLOAD_LIMIT_PER_HOUR || 300);
  const [{ n }] = await db.query<{ n: number }>(
    `SELECT ((SELECT count(*) FROM runs WHERE created_at > now() - interval '1 hour') +
             (SELECT count(*) FROM rejections WHERE created_at > now() - interval '1 hour'))::int AS n`,
  );
  if (n >= limit) {
    return { status: 429, body: { ok: false, errors: [{ code: 'RATE_LIMITED', sheet: null, row: null, message: `More than ${limit} uploads in the last hour. Please wait and try again.` }], warnings } };
  }

  // ---------- 3. email provider must be usable before we create anything
  let sender;
  try {
    sender = await getSender(input.mode);
  } catch (e) {
    if (e instanceof EmailConfigError) return { status: 503, body: { ok: false, errors: [{ code: 'EMAIL_NOT_CONFIGURED', sheet: null, row: null, message: e.message }], warnings } };
    throw e;
  }

  // ---------- 4. create the run (one transaction)
  const runId = randomUUID();
  const t0 = input.now ?? Date.now(); // D-30
  const ev = validated.event;
  const closeAt = await db.tx(async (q) => {
    const c = await insertRun(q, { id: runId, event: ev, mode: input.mode, t0, warnings, filename, sandboxSpeed: input.sandboxSpeed });
    await insertGuests(q, runId, validated!.guests);
    await ledger(q, {
      runId,
      kind: 'run_created',
      reason: `${input.mode === 'sandbox' ? 'SANDBOX' : 'REAL'} run for ${ev.eventId} "${ev.eventName}": ${validated!.guests.length} guests, capacity ${ev.venueCapacity}, reminder gap ${ev.reminderGapMinutes} min, window ${ev.rsvpWindowMinutes} min${warnings.length ? `, ${warnings.length} warning(s)` : ''}`,
      data: { filename, warnings, vips: validated!.guests.filter((g) => g.vip).map((g) => g.guestId) },
      virtualAt: input.mode === 'sandbox' ? t0 : null,
    });
    return c;
  });

  // ---------- 5. send invites now (D-100: time-boxed; the tick finishes the rest)
  const run = (await getRun(db, runId))!;
  const guests = await loadGuests(db, runId);
  if (input.mode === 'sandbox') await seedSimReplies(db, run, guests); // D-109: simulated guests' replies
  const planned = nextActions(runInfo(run), guests, t0).filter((a) => a.kind === 'invite');
  const sum = await queueAndSend(db, sender, run, planned, guests, { baseUrl: input.baseUrl, deadline: Date.now() + INVITE_TIME_BUDGET_MS, virtualNow: input.mode === 'sandbox' ? t0 : null });
  const pending = planned.length - sum.sent - sum.failed - sum.skipped_existing;
  if (pending === 0) await db.query(`UPDATE runs SET state='open' WHERE id=$1 AND state='sending_invites'`, [runId]);

  return {
    status: 201,
    body: {
      ok: true,
      run_id: runId,
      event_id: ev.eventId,
      mode: input.mode,
      guests: validated.guests.length,
      invites_scheduled_at: new Date(t0).toISOString(),
      window_closes_at: new Date(closeAt).toISOString(),
      invites: { sent: sum.sent, failed: sum.failed, pending, provider: sender.name },
      warnings,
      links: {
        status: `/api/events/${runId}`,
        report: `/api/events/${runId}/report`,
        dashboard: `/runs/${runId}`,
      },
    },
  };
}

async function reject(
  getDb: () => Promise<Db>,
  r: { errors: Issue[]; warnings: Issue[]; eventId: string | null; hostEmail: string | null; filename: string; mode: 'real' | 'sandbox' },
): Promise<HttpResult> {
  // D-12: email the host if we have a valid address. Failures here never change the 400.
  let emailStatus = 'not_sent: no valid host email in the file';
  if (r.hostEmail) {
    if (r.mode === 'sandbox') emailStatus = 'not_sent: sandbox upload';
    else {
      try {
        const sender = await getSender('real');
        const email = rejectionEmail(r.eventId, r.errors, r.filename);
        await sender.send({ to: r.hostEmail, subject: email.subject, text: email.text, html: renderEmailHtml(email.subject, email.text, { forHost: true }), messageId: makeMessageId('rejected', 'HOST', 'rejection', 1), headers: { 'X-BB-Kind': 'rejection' } });
        emailStatus = `sent to ${r.hostEmail} via ${sender.name}`;
      } catch (e) {
        emailStatus = `not_sent: ${(e as Error).message?.slice(0, 200)}`;
      }
    }
  }
  try {
    const db = await getDb();
    const id = await insertRejection(db, { eventId: r.eventId, hostEmail: r.hostEmail, filename: r.filename, errors: r.errors, warnings: r.warnings, emailStatus });
    await ledger(db, { runId: null, kind: 'upload_rejected', reason: `[${r.eventId ?? 'NO-EVENT-ID'}] ${r.errors.length} error(s): ${r.errors.map((e) => e.code).join(', ')}`, data: { rejection_id: id, email: emailStatus } });
  } catch {
    // DB down: still answer the uploader clearly.
  }
  return { status: 400, body: { ok: false, event_id: r.eventId, errors: r.errors, warnings: r.warnings, rejection_email: emailStatus } };
}
