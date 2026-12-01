export interface Candidate {
  guestId: string;
  vip: boolean;
  partySize: number;
  attendingSince: number; // reply time that made them attending
  rosterOrder: number;
}

export interface AllocationStep {
  guestId: string;
  decision: 'SEATED' | 'WAITLISTED';
  position: number; // 1-based position in the allocation order
  partySize: number;
  seatsLeftBefore: number;
  vip: boolean;
}

export interface Allocation {
  seated: string[];
  waitlisted: string[];
  used: number;
  capacity: number;
  steps: AllocationStep[];
}

/** D-82/D-83: VIPs first, then reply order, then roster order. */
export function allocationOrder(cands: Candidate[]): Candidate[] {
  return [...cands].sort(
    (a, b) =>
      Number(b.vip) - Number(a.vip) || a.attendingSince - b.attendingSince || a.rosterOrder - b.rosterOrder,
  );
}

/**
 * Seat whole parties in order. A party that doesn't fit is waitlisted and we
 * keep going, so a later smaller party can still take the last seats.
 * Guarantee: used <= capacity, and no party is ever split.
 */
export function allocate(cands: Candidate[], capacity: number): Allocation {
  const cap = Math.max(0, Math.floor(capacity));
  let used = 0;
  const seated: string[] = [];
  const waitlisted: string[] = [];
  const steps: AllocationStep[] = [];
  allocationOrder(cands).forEach((c, i) => {
    const size = Math.max(1, Math.floor(c.partySize));
    const left = cap - used;
    const fits = size <= left;
    steps.push({ guestId: c.guestId, decision: fits ? 'SEATED' : 'WAITLISTED', position: i + 1, partySize: size, seatsLeftBefore: left, vip: c.vip });
    if (fits) {
      used += size;
      seated.push(c.guestId);
    } else waitlisted.push(c.guestId);
  });
  return { seated, waitlisted, used, capacity: cap, steps };
}
