-- Non-billable write successes only. Never persist file contents or bearer material.
CREATE TABLE design_mcp_usage (
  project_id TEXT NOT NULL REFERENCES design_projects(project_id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  version_id TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL CHECK (source = 'mcp'),
  tool TEXT NOT NULL CHECK (tool = 'design_write_entry'),
  app_user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  workspace_member_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome = 'success'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (project_id, request_id)
);
