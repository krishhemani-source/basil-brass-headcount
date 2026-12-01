// Close a run (D-80): every reply received before close is already read by the tick;
// then lock (state 'closing'), allocate, store finals, send escalations → waitlist → report.
// Safe to repeat: the plan is stored once in runs.close_result and every email has a unique key.
import { planClose, type CloseResult } from '../core/close';
import type { Db } from '../db/pool';
import { getRun, ledger, loadGuests, runInfo, type RunRow } from '../db/repo';
import type { EmailSender } from '../email/sender';
import { auditUrl, MAX_ATTEMPTS, queueAndSend } from './sendQueue';

type Stored = Pick<CloseResult, 'finals' | 'why' | 'sends' | 'suppressed' | 'reportText'> & { seated: string[]; waitlisted: string[] };

export async function closeRun(db: Db, run0: RunRow, sender: EmailSender, ctx: { baseUrl: string; deadline: number; virtualNow: number | null }) {
  let run = run0;
  if (run.state !== 'closing') {
    // 3. lock: from here no reply can change anything (late ones are 'after_close')
    const locked = await db.query(`UPDATE runs SET state='closing', close_step='allocate' WHERE id=$1 AND state IN ('sending_invites','open') RETURNING id`, [run.id]);
    if (!locked.length) return { state: (await getRun(db, run.id))!.state };
    await ledger(db, { runId: run.id, kind: 'run_closing', reason: 'RSVP window closed. Every reply received before the deadline has been read; allocating seats.', virtualAt: ctx.virtualNow });
    run = (await getRun(db, run.id))!;
  }

  // 4. allocate once, store the result
  let plan = run.close_result as Stored | null;
  if (!plan) {
    const guests = await loadGuests(db, run.id);
    const r = planClose(runInfo(run), guests, auditUrl(ctx.baseUrl, run.id));
    plan = { finals: r.finals, why: r.why, sends: r.sends, suppressed: r.suppressed, reportText: r.reportText, seated: r.allocation.seated, waitlisted: r.allocation.waitlisted };
    await db.tx(async (q) => {
      const claimed = await q.query(`UPDATE runs SET close_result=$2, report_text=$3, close_step='send' WHERE id=$1 AND close_result IS NULL RETURNING id`, [run.id, JSON.stringify(plan), plan!.reportText]);
      if (!claimed.length) return;
      for (const f of plan!.finals) {
        await q.query('UPDATE guests SET final_status=$3, final_count=$4, why=$5 WHERE run_id=$1 AND guest_id=$2', [run.id, f.guestId, f.status, f.count, plan!.why[f.guestId]]);
        await ledger(q, { runId: run.id, guestId: f.guestId, kind: 'final', reason: plan!.why[f.guestId], virtualAt: ctx.virtualNow });
      }
      const total = plan!.finals.reduce((s, f) => s + (f.status === 'ATTENDING' ? f.count : 0), 0);
      await ledger(q, {
        runId: run.id, kind: 'allocation',
        reason: `${total} of ${run.venue_capacity} seats filled: ${plan!.seated.length} part${plan!.seated.length === 1 ? 'y' : 'ies'} seated, ${plan!.waitlisted.length} waitlisted. Order: VIPs first, then by reply time; whole parties only.`,
        data: { seated: plan!.seated, waitlisted: plan!.waitlisted },
        virtualAt: ctx.virtualNow,
      });
    });
    plan = ((await getRun(db, run.id))!.close_result as Stored) ?? plan;
  }

  // 5. emails, in the required order (escalations, waitlist, report). The host is never the caterer.
  const guests = await loadGuests(db, run.id);
  const sum = await queueAndSend(db, sender, run, plan.sends, guests, { baseUrl: ctx.baseUrl, deadline: ctx.deadline, virtualNow: ctx.virtualNow, reportText: plan.reportText, suppress: plan.suppressed });

  // 6. closed once the report is out (or definitely can't be sent: it's still on the dashboard and API)
  const [rep] = await db.query<{ status: string; attempts: number }>(`SELECT status, attempts FROM outbound WHERE run_id=$1 AND kind='report'`, [run.id]);
  const done = rep && (rep.status === 'sent' || rep.status === 'unknown' || (rep.status === 'failed' && rep.attempts >= MAX_ATTEMPTS));
  if (done && sum.stopped_for_time === 0) {
    const fin = await db.query(`UPDATE runs SET state='closed', close_step='done', closed_at=now() WHERE id=$1 AND state='closing' RETURNING id`, [run.id]);
    if (fin.length)
      await ledger(db, {
        runId: run.id, kind: 'run_closed',
        reason: rep.status === 'sent' ? `Final headcount emailed to the host (${run.host_email}). The caterer is never contacted by this app.` : `Report email could not be confirmed (${rep.status}); the report is on the dashboard and at the report link.`,
        virtualAt: ctx.virtualNow,
      });
  }
  return { state: (await getRun(db, run.id))!.state, sends: sum };
}
