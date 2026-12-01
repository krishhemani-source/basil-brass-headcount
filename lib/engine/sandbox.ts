// Practice runs ("time machine", D-107..D-109). Opt-in only. Never touches the internet:
// emails go to the outbox, replies come from personas, and the clock runs faster:
//   virtual_now = origin_virtual + (real_now − origin_real) × speed
// Every rule is the same code as a real run.
import { isAutoReply } from '../core/autoReply';
import { assignPersonas, scriptFor } from '../core/personas';
import { cleanReply } from '../core/replyCleaner';
import type { Db } from '../db/pool';
import { ledger, type LoadedGuest, type RunRow } from '../db/repo';

export const MIN_SPEED = 1;
export const MAX_SPEED = 600;

export function virtualNow(run: RunRow, realNow: number): number {
  if (run.mode !== 'sandbox' || !run.sandbox_origin_real || !run.sandbox_origin_virtual) return realNow;
  const speed = Number(run.sandbox_speed ?? 30);
  return new Date(run.sandbox_origin_virtual).getTime() + (realNow - new Date(run.sandbox_origin_real).getTime()) * speed;
}

export async function seedSimReplies(db: Db, run: RunRow, guests: { guestId: string }[]) {
  const t0 = new Date(run.t0).getTime();
  const closeAt = new Date(run.close_at).getTime();
  const personas = assignPersonas(run.id, guests.map((g) => g.guestId));
  for (const g of guests) {
    const p = personas.get(g.guestId)!;
    const script = scriptFor(p, t0, closeAt);
    if (!script.length) {
      await db.query(`INSERT INTO sim_replies (run_id, guest_id, seq, persona, due_virtual_at, text, delivered) VALUES ($1,$2,0,$3,$4,'',true) ON CONFLICT DO NOTHING`, [run.id, g.guestId, p.key, new Date(closeAt)]);
      continue;
    }
    for (let i = 0; i < script.length; i++) {
      await db.query(`INSERT INTO sim_replies (run_id, guest_id, seq, persona, due_virtual_at, text, headers) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`, [
        run.id, g.guestId, i + 1, p.key, new Date(script[i].at), script[i].text, JSON.stringify(script[i].headers ?? {}),
      ]);
    }
  }
}

/** Deliver simulated replies whose virtual time has come. Same rules as Gmail mail (D-55, D-60). */
export async function deliverDueReplies(db: Db, run: RunRow, guests: Map<string, LoadedGuest>, vnow: number): Promise<number> {
  const due = await db.query<{ guest_id: string; seq: number; due_virtual_at: Date; text: string; headers: Record<string, string> | string }>(
    `SELECT guest_id, seq, due_virtual_at, text, headers FROM sim_replies WHERE run_id=$1 AND NOT delivered AND due_virtual_at <= $2 ORDER BY due_virtual_at, guest_id, seq`,
    [run.id, new Date(vnow)],
  );
  const closeAt = new Date(run.close_at).getTime();
  let n = 0;
  for (const d of due) {
    const g = guests.get(d.guest_id);
    const headers = typeof d.headers === 'string' ? JSON.parse(d.headers) : (d.headers ?? {});
    const at = new Date(d.due_virtual_at).getTime();
    const claimed = await db.query(`UPDATE sim_replies SET delivered=true WHERE run_id=$1 AND guest_id=$2 AND seq=$3 AND NOT delivered RETURNING seq`, [run.id, d.guest_id, d.seq]);
    if (!claimed.length || !g) continue;
    const disposition = at >= closeAt ? 'after_close' : isAutoReply(headers, '', d.text) ? 'auto_reply' : 'reply';
    const uid = g.rosterOrder * 100 + d.seq;
    const rows = await db.query<{ id: string }>(
      `INSERT INTO inbound (source, mailbox, uidvalidity, uid, from_email, subject, received_at, headers, raw_text, clean_text, run_id, guest_id, match_method, disposition, parse_status)
       VALUES ('sandbox',$1,0,$2,$3,$4,$5,$6,$7,$8,$9,$10,'simulated',$11,$12) ON CONFLICT ON CONSTRAINT inbound_uid_uq DO NOTHING RETURNING id`,
      [`sandbox:${run.id}`, uid, g.email.toLowerCase(), `Re: [${run.event_id}]`, new Date(at), JSON.stringify(headers), d.text, cleanReply(d.text), run.id, g.guestId, disposition, disposition === 'reply' ? 'pending' : 'not_needed'],
    );
    if (!rows.length) continue;
    n++;
    const reason =
      disposition === 'reply' ? `simulated reply from ${g.guestId}: "${d.text.slice(0, 120)}"`
      : disposition === 'auto_reply' ? `automatic reply from ${g.guestId} ignored (D-55); reminders continue`
      : `reply from ${g.guestId} arrived after the RSVP window closed; ignored (D-60)`;
    await ledger(db, { runId: run.id, guestId: g.guestId, kind: disposition === 'reply' ? 'email_received' : `inbound_${disposition}`, reason, data: { inbound_id: rows[0].id }, virtualAt: at });
  }
  return n;
}

/** Change the practice clock's speed without jumping in time (re-anchor the origin). */
export async function setSpeed(db: Db, run: RunRow, speed: number, realNow: number) {
  const s = Math.max(MIN_SPEED, Math.min(MAX_SPEED, Math.round(speed)));
  const v = virtualNow(run, realNow);
  await db.query(`UPDATE runs SET sandbox_speed=$2, sandbox_origin_real=$3, sandbox_origin_virtual=$4 WHERE id=$1 AND mode='sandbox'`, [run.id, s, new Date(realNow), new Date(v)]);
  await ledger(db, { runId: run.id, kind: 'clock', reason: `practice clock speed set to ${s}×`, virtualAt: v });
  return s;
}

/** Jump the practice clock to a moment (e.g. just after close). Never backwards. */
export async function jumpTo(db: Db, run: RunRow, targetVirtual: number, realNow: number) {
  const v = Math.max(virtualNow(run, realNow), targetVirtual);
  await db.query(`UPDATE runs SET sandbox_origin_real=$2, sandbox_origin_virtual=$3 WHERE id=$1 AND mode='sandbox'`, [run.id, new Date(realNow), new Date(v)]);
  await ledger(db, { runId: run.id, kind: 'clock', reason: `practice clock jumped forward to ${new Date(v).toISOString()}`, virtualAt: v });
}
