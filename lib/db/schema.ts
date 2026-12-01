// GENERATED from lib/db/schema.sql by `npm run schema`. Do not edit by hand.
export const SCHEMA_SQL = `
-- Basil & Brass Headcount schema. Idempotent: safe to run many times.
-- All times are timestamptz (UTC).

CREATE TABLE IF NOT EXISTS runs (
  id                     uuid PRIMARY KEY,
  event_id               text NOT NULL,
  event_name             text NOT NULL,
  venue_capacity         integer NOT NULL CHECK (venue_capacity > 0),
  host_email             text NOT NULL,
  reminder_gap_min       numeric NOT NULL CHECK (reminder_gap_min > 0),
  rsvp_window_min        numeric NOT NULL CHECK (rsvp_window_min > 0),
  mode                   text NOT NULL CHECK (mode IN ('real','sandbox')),
  state                  text NOT NULL CHECK (state IN ('sending_invites','open','closing','closed')),
  close_step             text,
  t0                     timestamptz NOT NULL,
  close_at               timestamptz NOT NULL,
  closed_at              timestamptz,
  warnings               jsonb NOT NULL DEFAULT '[]',
  source_filename        text,
  sandbox_speed          numeric,
  sandbox_origin_real    timestamptz,
  sandbox_origin_virtual timestamptz,
  close_result           jsonb,
  report_text            text,
  created_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS runs_open_idx ON runs (state) WHERE state <> 'closed';

CREATE TABLE IF NOT EXISTS guests (
  run_id                 uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  guest_id               text NOT NULL,
  roster_order           integer NOT NULL,
  excel_row              integer NOT NULL,
  name                   text NOT NULL DEFAULT '',
  email                  text NOT NULL,
  vip                    boolean NOT NULL,
  answer                 text NOT NULL DEFAULT 'none' CHECK (answer IN ('none','attending','declined','unclear')),
  plus_ones              integer NOT NULL DEFAULT 0,
  attending_since        timestamptz,
  answer_evidence        text,
  first_human_reply_at   timestamptz,
  opted_out              boolean NOT NULL DEFAULT false,
  opt_out_evidence       text,
  dietary                jsonb NOT NULL DEFAULT '[]',
  clarify_ask            text,
  clarification_failed   boolean NOT NULL DEFAULT false,
  final_status           text CHECK (final_status IN ('ATTENDING','DECLINED','WAITLISTED','NO_REPLY')),
  final_count            integer,
  why                    text,
  PRIMARY KEY (run_id, guest_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS guests_run_email_uq ON guests (run_id, lower(email));
CREATE INDEX IF NOT EXISTS guests_email_idx ON guests (lower(email));

-- D-95: the unique key is what makes double-sends impossible.
CREATE TABLE IF NOT EXISTS outbound (
  id           bigserial PRIMARY KEY,
  run_id       uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  target       text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('invite','reminder','clarify','waitlist','escalation','report')),
  seq          integer NOT NULL,
  to_email     text NOT NULL,
  subject      text NOT NULL,
  body         text NOT NULL,
  message_id   text NOT NULL UNIQUE,
  provider     text,
  status       text NOT NULL CHECK (status IN ('queued','sending','sent','failed','unknown','suppressed')),
  attempts     integer NOT NULL DEFAULT 0,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz,
  virtual_at   timestamptz,
  CONSTRAINT outbound_send_key UNIQUE (run_id, target, kind, seq)
);
CREATE INDEX IF NOT EXISTS outbound_status_idx ON outbound (status) WHERE status IN ('queued','sending','failed');

CREATE TABLE IF NOT EXISTS rejections (
  id            bigserial PRIMARY KEY,
  event_id      text,
  host_email    text,
  filename      text,
  errors        jsonb NOT NULL,
  warnings      jsonb NOT NULL DEFAULT '[]',
  email_status  text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS inbound (
  id              bigserial PRIMARY KEY,
  source          text NOT NULL CHECK (source IN ('imap','sandbox')),
  mailbox         text,
  uidvalidity     bigint,
  uid             bigint,
  message_id      text,
  in_reply_to     text,
  references_ids  text[] NOT NULL DEFAULT '{}',
  from_email      text,
  subject         text,
  received_at     timestamptz NOT NULL,
  headers         jsonb NOT NULL DEFAULT '{}',
  raw_text        text,
  clean_text      text,
  run_id          uuid REFERENCES runs(id) ON DELETE CASCADE,
  guest_id        text,
  match_method    text,
  disposition     text NOT NULL,
  parse_status    text NOT NULL DEFAULT 'not_needed' CHECK (parse_status IN ('pending','done','not_needed')),
  parse_attempts  integer NOT NULL DEFAULT 0,
  next_parse_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inbound_uid_uq UNIQUE (mailbox, uidvalidity, uid)
);
CREATE INDEX IF NOT EXISTS inbound_pending_idx ON inbound (run_id) WHERE parse_status = 'pending';

CREATE TABLE IF NOT EXISTS parses (
  id          bigserial PRIMARY KEY,
  inbound_id  bigint NOT NULL REFERENCES inbound(id) ON DELETE CASCADE,
  parser      text NOT NULL,
  model       text,
  raw_output  jsonb,
  checked     jsonb,
  dropped     jsonb NOT NULL DEFAULT '[]',
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- D-04: append-only. A trigger rejects UPDATE and DELETE.
CREATE TABLE IF NOT EXISTS ledger (
  id          bigserial PRIMARY KEY,
  run_id      uuid,
  guest_id    text,
  at          timestamptz NOT NULL DEFAULT now(),
  virtual_at  timestamptz,
  kind        text NOT NULL,
  reason      text NOT NULL,
  data        jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS ledger_run_idx ON ledger (run_id, id);

CREATE OR REPLACE FUNCTION ledger_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ledger is append-only';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS ledger_no_change ON ledger;
CREATE TRIGGER ledger_no_change BEFORE UPDATE OR DELETE ON ledger
  FOR EACH ROW EXECUTE FUNCTION ledger_append_only();

CREATE TABLE IF NOT EXISTS imap_state (
  mailbox      text PRIMARY KEY,
  uidvalidity  bigint NOT NULL,
  last_uid     bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS parse_cache (
  key         text PRIMARY KEY,
  output      jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS throttle (
  name     text PRIMARY KEY,
  last_at  timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS sim_replies (
  run_id          uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  guest_id        text NOT NULL,
  seq             integer NOT NULL,
  persona         text NOT NULL,
  due_virtual_at  timestamptz NOT NULL,
  text            text NOT NULL,
  headers         jsonb NOT NULL DEFAULT '{}',
  delivered       boolean NOT NULL DEFAULT false,
  PRIMARY KEY (run_id, guest_id, seq)
);

CREATE TABLE IF NOT EXISTS eval_runs (
  id       bigserial PRIMARY KEY,
  ran_at   timestamptz NOT NULL DEFAULT now(),
  parser   text NOT NULL,
  model    text,
  summary  jsonb NOT NULL,
  rows     jsonb NOT NULL
);

-- M3: per-run lease so two ticks never advance the same run at once (D-99).
ALTER TABLE runs ADD COLUMN IF NOT EXISTS lease_until timestamptz;
-- M3: matching replies by our Message-IDs needs this lookup to be fast.
CREATE INDEX IF NOT EXISTS inbound_run_guest_idx ON inbound (run_id, guest_id);
-- M3: when the last send attempt started (stuck 'sending' rows become 'unknown', D-98).
ALTER TABLE outbound ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz;
`;
