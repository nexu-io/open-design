-- Initial standalone schema for workflow-apps-api.
-- Intentionally decoupled from opengame's workspaces/users tables via logical IDs.

CREATE TABLE IF NOT EXISTS workflow_apps (
  slug VARCHAR(80) PRIMARY KEY,
  workspace_id VARCHAR(128),
  created_by_user_id VARCHAR(128),
  name VARCHAR(200) NOT NULL,
  headline VARCHAR(300) NOT NULL DEFAULT '',
  subtitle TEXT NOT NULL DEFAULT '',
  category VARCHAR(80) NOT NULL DEFAULT 'Custom App',
  ui_mode VARCHAR(32) NOT NULL DEFAULT 'schema_form',
  orchestrator_kind VARCHAR(32) NOT NULL DEFAULT 'atomic_chain',
  design_share_slug VARCHAR(128),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  visibility VARCHAR(32) NOT NULL DEFAULT 'unlisted_link',
  published BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workflow_apps_workspace
  ON workflow_apps (workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS workflow_app_runs (
  workspace_id VARCHAR(128) NOT NULL,
  user_id VARCHAR(128) NOT NULL,
  run_id VARCHAR(64) NOT NULL,
  batch_id VARCHAR(64) NOT NULL,
  app_slug VARCHAR(80) NOT NULL,
  title VARCHAR(200) NOT NULL,
  mode VARCHAR(32) NOT NULL DEFAULT 'auto',
  status VARCHAR(32) NOT NULL DEFAULT 'queued',
  current_step VARCHAR(64) NOT NULL DEFAULT 'queued',
  input JSONB NOT NULL,
  state JSONB NOT NULL,
  actor_snapshot JSONB,
  error_message TEXT,
  credits_charged INTEGER NOT NULL DEFAULT 0,
  lease_owner VARCHAR(128),
  lease_until TIMESTAMPTZ,
  created_at_ms BIGINT NOT NULL,
  updated_at_ms BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT pk_workflow_app_runs PRIMARY KEY (workspace_id, run_id)
);

CREATE INDEX IF NOT EXISTS idx_workflow_app_runs_owner_app
  ON workflow_app_runs (workspace_id, user_id, app_slug, created_at_ms DESC);

CREATE INDEX IF NOT EXISTS idx_workflow_app_runs_worker_poll
  ON workflow_app_runs (status, lease_until, updated_at_ms);
