CREATE TABLE IF NOT EXISTS tv_auth_sessions (
  session_sha256 text PRIMARY KEY CHECK (session_sha256 ~ '^[a-f0-9]{64}$'),
  auth_user_id text NOT NULL,
  app_user_id text NOT NULL,
  workspace_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS tv_sessions_expiry ON tv_auth_sessions(expires_at);

CREATE TABLE IF NOT EXISTS tv_projects (
  workspace_id text NOT NULL,
  project_id text NOT NULL,
  owner_member_id text NOT NULL,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, project_id)
);

CREATE TABLE IF NOT EXISTS tv_canvases (
  workspace_id text NOT NULL,
  project_id text NOT NULL,
  canvas_id text NOT NULL,
  graph jsonb NOT NULL DEFAULT '{}',
  node_positions jsonb NOT NULL DEFAULT '{}',
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  PRIMARY KEY (workspace_id, project_id, canvas_id),
  FOREIGN KEY (workspace_id, project_id) REFERENCES tv_projects ON DELETE CASCADE
);
CREATE OR REPLACE FUNCTION tv_canvas_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.revision := OLD.revision + (NEW.graph IS DISTINCT FROM OLD.graph)::int;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER tv_canvas_revision BEFORE UPDATE ON tv_canvases
  FOR EACH ROW EXECUTE FUNCTION tv_canvas_revision();
