ALTER TABLE tv_jobs ADD COLUMN IF NOT EXISTS heartbeat_at timestamptz;

CREATE INDEX IF NOT EXISTS tv_jobs_active_idx ON tv_jobs (workspace_id, status)
  WHERE status IN ('queued', 'running', 'cancelling');
