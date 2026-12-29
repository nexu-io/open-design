-- Keep previous requests across round trips so a delayed retry cannot move a project again.
CREATE TABLE design_project_moves (
  project_id TEXT NOT NULL REFERENCES design_projects(project_id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  app_user_id TEXT NOT NULL,
  source_workspace_id TEXT NOT NULL,
  source_member_id TEXT NOT NULL,
  destination_workspace_id TEXT NOT NULL,
  destination_member_id TEXT NOT NULL,
  destination_visibility TEXT NOT NULL CHECK (destination_visibility IN ('private', 'team')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, request_id),
  CHECK (source_workspace_id <> destination_workspace_id)
);
