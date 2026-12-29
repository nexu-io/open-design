CREATE TABLE IF NOT EXISTS tv_internal_canvas_requests (
  workspace_id text NOT NULL,
  request_id text NOT NULL,
  project_id text NOT NULL,
  canvas_id text NOT NULL,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, request_id)
);
