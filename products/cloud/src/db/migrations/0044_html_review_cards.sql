-- Keep delivery receipts after deletion so a stale card can still be retired.
CREATE TABLE IF NOT EXISTS html_review_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id text NOT NULL,
  version text NOT NULL,
  status text NOT NULL DEFAULT 'ready',
  lease uuid NOT NULL DEFAULT gen_random_uuid(),
  screening_hint text,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  uncertain_since timestamptz,
  message_id text UNIQUE,
  result jsonb,
  UNIQUE (submission_id, version)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_html_review_cards_due ON html_review_cards (next_attempt_at, id)
  WHERE status IN ('ready', 'sending', 'screening');
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS html_review_receipts (
  event_id text PRIMARY KEY,
  nonce text NOT NULL UNIQUE,
  received_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_html_review_receipts_date ON html_review_receipts (received_at);
