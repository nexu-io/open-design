-- Persist optional single-node target on confirmed quotes so retake verification
-- and internal quote status lookups enforce exact batch vs. single-node scope.
ALTER TABLE tv_quote_confirmations
  ADD COLUMN IF NOT EXISTS node_id text;
