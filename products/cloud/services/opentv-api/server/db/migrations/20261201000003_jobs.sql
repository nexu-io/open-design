CREATE TABLE IF NOT EXISTS tv_dag_runs (
  workspace_id text NOT NULL,
  project_id text NOT NULL,
  canvas_id text NOT NULL,
  run_id text NOT NULL,
  revision bigint NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, run_id),
  FOREIGN KEY (workspace_id, project_id, canvas_id) REFERENCES tv_canvases
);
CREATE TABLE IF NOT EXISTS tv_jobs (
  workspace_id text NOT NULL,
  job_id text NOT NULL,
  run_id text NOT NULL,
  node_id text NOT NULL,
  amr_workspace_member_id text NOT NULL,
  amr_workspace_role text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN
    ('queued','submitting','running','succeeded','failed','cancelling','cancelled','skipped_upstream_failed')),
  PRIMARY KEY (workspace_id, job_id),
  FOREIGN KEY (workspace_id, run_id) REFERENCES tv_dag_runs
);
