CREATE TABLE IF NOT EXISTS tv_video_orders (
  workspace_id text NOT NULL,
  job_id text NOT NULL,
  order_seq bigint NOT NULL CHECK (order_seq > 0),
  idempotency_key text NOT NULL UNIQUE,
  request_body_sha256 text NOT NULL CHECK (request_body_sha256 ~ '^[0-9a-f]{64}$'),
  task_id text,
  status text NOT NULL DEFAULT 'submitting' CHECK (status IN
    ('submitting','queued','running','cancelling','cancelled','succeeded','failed')),
  inspect_at timestamptz NOT NULL DEFAULT now() + interval '30 seconds',
  PRIMARY KEY (workspace_id, job_id, order_seq),
  FOREIGN KEY (workspace_id, job_id) REFERENCES tv_jobs
);
CREATE UNIQUE INDEX IF NOT EXISTS tv_active_order ON tv_video_orders(workspace_id, job_id)
  WHERE status IN ('submitting','queued','running','cancelling');
CREATE INDEX IF NOT EXISTS tv_orders_due ON tv_video_orders(inspect_at)
  WHERE status IN ('submitting','queued','running','cancelling');
