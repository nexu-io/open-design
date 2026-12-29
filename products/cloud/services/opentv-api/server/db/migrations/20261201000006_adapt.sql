CREATE TABLE IF NOT EXISTS tv_adapt_sources (
  workspace_id text NOT NULL,
  source_id text NOT NULL,
  blob_sha256 text NOT NULL,
  PRIMARY KEY (workspace_id, source_id),
  FOREIGN KEY (workspace_id, blob_sha256) REFERENCES tv_workspace_blobs
);
CREATE OR REPLACE TRIGGER tv_source_refs AFTER INSERT OR UPDATE OF workspace_id, blob_sha256 OR DELETE
  ON tv_adapt_sources FOR EACH ROW EXECUTE FUNCTION tv_blob_refs();

CREATE TABLE IF NOT EXISTS tv_adapt_runs (
  workspace_id text NOT NULL,
  run_id text NOT NULL,
  source_id text NOT NULL,
  project_id text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, run_id),
  FOREIGN KEY (workspace_id, source_id) REFERENCES tv_adapt_sources,
  FOREIGN KEY (workspace_id, project_id) REFERENCES tv_projects
);
