-- Incremental foundation alignment (safe on both empty DB and populated 0001-0007 DB).

-- 1. First-login / no-default-workspace support for OIDC sessions.
ALTER TABLE tv_auth_sessions ALTER COLUMN workspace_id DROP NOT NULL;

-- 2. Node+input active order deduplication + quote/execution binding on tv_video_orders.
ALTER TABLE tv_video_orders
  ADD COLUMN IF NOT EXISTS project_id text,
  ADD COLUMN IF NOT EXISTS canvas_id text,
  ADD COLUMN IF NOT EXISTS node_id text,
  ADD COLUMN IF NOT EXISTS batch_id text,
  ADD COLUMN IF NOT EXISTS quote_id text,
  ADD COLUMN IF NOT EXISTS execution_id text,
  ADD COLUMN IF NOT EXISTS retry_reason text
    CHECK (retry_reason IS NULL OR retry_reason IN ('user_confirmed_regenerate'));

UPDATE tv_video_orders o
SET project_id = r.project_id,
    canvas_id = r.canvas_id,
    node_id = j.node_id
FROM tv_jobs j
JOIN tv_dag_runs r ON r.workspace_id = j.workspace_id AND r.run_id = j.run_id
WHERE o.workspace_id = j.workspace_id
  AND o.job_id = j.job_id
  AND (o.project_id IS NULL OR o.canvas_id IS NULL OR o.node_id IS NULL);

ALTER TABLE tv_video_orders
  ALTER COLUMN project_id SET NOT NULL,
  ALTER COLUMN canvas_id SET NOT NULL,
  ALTER COLUMN node_id SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS tv_active_node_order
  ON tv_video_orders(workspace_id, project_id, canvas_id, node_id, request_body_sha256)
  WHERE status IN ('submitting','queued','running','cancelling')
    AND retry_reason IS DISTINCT FROM 'user_confirmed_regenerate';

-- 3. Bind quote confirmations to batch, input fingerprint, unique execution_id, and revocation state.
ALTER TABLE tv_quote_confirmations
  ADD COLUMN IF NOT EXISTS batch_id text,
  ADD COLUMN IF NOT EXISTS input_fingerprint text
    CHECK (input_fingerprint IS NULL OR input_fingerprint ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS execution_id text,
  ADD COLUMN IF NOT EXISTS auth_user_id text,
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS tv_quote_execution_uq
  ON tv_quote_confirmations(workspace_id, execution_id)
  WHERE execution_id IS NOT NULL;

-- 4. Per-canvas MCP write receipts (multi-canvas projects must not collide on revision).
ALTER TABLE tv_mcp_requests
  ADD COLUMN IF NOT EXISTS canvas_id text,
  ADD COLUMN IF NOT EXISTS operation_kind text NOT NULL DEFAULT 'canvas_write'
    CHECK (operation_kind IN ('canvas_write','run','cancel','project_write'));

DROP INDEX IF EXISTS tv_mcp_receipt;
CREATE UNIQUE INDEX IF NOT EXISTS tv_mcp_receipt
  ON tv_mcp_requests(workspace_id, project_id, COALESCE(canvas_id, ''), receipt_revision)
  WHERE state = 'completed' AND operation_kind = 'canvas_write';

-- 5. AdaptStudio zero-project runs and story-text / direct-url / sample sources without pre-existing blob.
ALTER TABLE tv_adapt_sources
  ALTER COLUMN blob_sha256 DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS source_kind text NOT NULL DEFAULT 'upload'
    CHECK (source_kind IN ('upload','direct_url','sample','story_text')),
  ADD COLUMN IF NOT EXISTS source_text text,
  ADD COLUMN IF NOT EXISTS source_key text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tv_adapt_sources_payload_check'
  ) THEN
    ALTER TABLE tv_adapt_sources
      ADD CONSTRAINT tv_adapt_sources_payload_check
      CHECK (blob_sha256 IS NOT NULL OR source_text IS NOT NULL OR source_kind IN ('direct_url','sample'));
  END IF;
END $$;

ALTER TABLE tv_adapt_runs ALTER COLUMN project_id DROP NOT NULL;
