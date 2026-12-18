-- A confirmed removal outlives individual source sessions, including unseen ones.
CREATE TABLE design_platform_member_removals (
  workspace_id TEXT NOT NULL,
  workspace_member_id TEXT NOT NULL,
  app_user_id TEXT NOT NULL,
  removed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sessions_revoked_at TIMESTAMPTZ,
  PRIMARY KEY (workspace_id, workspace_member_id, app_user_id)
);

CREATE INDEX design_platform_pending_removals_idx ON design_platform_member_removals (workspace_id, removed_at)
  WHERE sessions_revoked_at IS NULL;
