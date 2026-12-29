-- Persist per-node confirmed execution snapshots (model, effective specs, unit price,
-- bound reference assets) and canonical input digest on confirmed quotes so deferred
-- runs, worker dispatch, and post-writeback retakes verify exact parity (OPEND-8891).
ALTER TABLE tv_quote_confirmations
  ADD COLUMN IF NOT EXISTS confirmed_snapshot jsonb;
