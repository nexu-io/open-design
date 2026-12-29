CREATE TABLE IF NOT EXISTS tv_interactive_stories (
  workspace_id text NOT NULL,
  project_id text NOT NULL,
  story_id text NOT NULL,
  draft jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (workspace_id, story_id),
  FOREIGN KEY (workspace_id, project_id) REFERENCES tv_projects ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS tv_interactive_releases (
  workspace_id text NOT NULL,
  story_id text NOT NULL,
  release_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  FOREIGN KEY (workspace_id, story_id) REFERENCES tv_interactive_stories ON DELETE CASCADE
);
