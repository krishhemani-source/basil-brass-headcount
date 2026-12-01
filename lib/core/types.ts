// Shared types for the pure core. All times are epoch milliseconds (UTC).

export const DIETARY_VOCAB = [
  'vegetarian', 'vegan', 'jain', 'eggetarian', 'halal', 'kosher', 'gluten-free',
  'dairy-free', 'nut allergy', 'seafood allergy', 'diabetic', 'other',
] as const;
export type DietaryLabel = (typeof DIETARY_VOCAB)[number];

export type Intent = 'attending' | 'declined' | 'unclear' | 'no_rsvp_content';
export type Person = 'guest' | 'plus_one';

/** What the AI (or rule parser) returns, before any checking. Untrusted. */
export interface RawParse {
  intent: Intent;
  attendance_evidence: string | null;
  plus_ones: number | null;
  plus_ones_evidence: string | null;
  dietary: { person: Person; label: string; evidence: string }[];
  opt_out: boolean;
  opt_out_evidence: string | null;
  confidence: number;
}

export interface DietaryEntry {
  person: Person;
  label: DietaryLabel;
  raw: string; // what the parser called it, kept for the ledger
  evidence: string;
}

/** A parse after code has checked every evidence quote (D-72). Trusted. */
export interface CheckedParse {
  intent: Intent;
  attendanceEvidence: string | null;
  plusOnes: number | null; // null = unknown / vague
  plusOnesEvidence: string | null;
  dietary: DietaryEntry[];
  optOut: boolean;
  optOutEvidence: string | null;
  confidence: number;
}

export interface DroppedFact {
  field: string;
  reason: string;
  value?: unknown;
}

export type Answer = 'none' | 'attending' | 'declined' | 'unclear';
export type ClarifyAsk = 'attendance' | 'party_size';

export interface GuestState {
  guestId: string;
  rosterOrder: number; // 0-based position in the uploaded sheet
  name: string;
  email: string;
  vip: boolean;

  answer: Answer;
  plusOnes: number; // meaningful only when answer === 'attending'
  attendingSince: number | null; // queue position (D-39)
  answerEvidence: string | null;
  firstHumanReplyAt: number | null;
  optedOut: boolean;
  optOutEvidence: string | null;
  dietary: DietaryEntry[];

  clarifyAsk: ClarifyAsk | null; // what we still need to ask
  /** true once a reply arrived after the clarification and it was still unclear */
  clarificationFailed: boolean;

  sends: {
    invite: boolean;
    reminders: number;
    lastReminderAt: number | null;
    clarify: boolean;
  };
}

export interface RunInfo {
  runId: string;
  eventId: string;
  eventName: string;
  capacity: number;
  hostEmail: string;
  t0: number;
  closeAt: number;
  gapMs: number;
}

export type GuestSendKind = 'invite' | 'reminder' | 'clarify';
export type SendKind = GuestSendKind | 'waitlist' | 'escalation' | 'report';

export interface PlannedSend {
  kind: SendKind;
  target: string; // guest_id or 'HOST'
  seq: number;
  reason: string;
  ask?: ClarifyAsk;
}

export type FinalStatus = 'ATTENDING' | 'DECLINED' | 'WAITLISTED' | 'NO_REPLY';

export interface LedgerNote {
  kind: string;
  guestId?: string;
  reason: string;
  data?: Record<string, unknown>;
}
