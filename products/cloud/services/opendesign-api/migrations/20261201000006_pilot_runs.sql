-- Preserve the original request scope across project moves, membership changes and logout.
-- Credential IDs are references only. The application seals grants and terminal results.
CREATE TABLE design_pilot_runs (
  workspace_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  app_user_id TEXT NOT NULL,
  auth_user_id TEXT NOT NULL,
  workspace_member_id TEXT NOT NULL,
  credential_kind TEXT NOT NULL CHECK (credential_kind IN ('session', 'mcp')),
  credential_id TEXT NOT NULL,
  credential_revision TEXT NOT NULL,
  input_hash TEXT NOT NULL CHECK (length(input_hash) = 64),
  session_id TEXT,
  command_id TEXT,
  grant_id TEXT,
  grant_expires_at TIMESTAMPTZ,
  sealed_grant TEXT,
  sealed_result TEXT,
  state TEXT NOT NULL CHECK (state IN ('dispatching', 'running', 'unknown', 'cancelling', 'settling', 'completed', 'failed', 'cancelled')),
  invalidated BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, project_id, request_id),
  CHECK (sealed_grant IS NULL OR (grant_id IS NOT NULL AND grant_expires_at IS NOT NULL)),
  CHECK (state NOT IN ('completed', 'failed', 'cancelled') OR (sealed_grant IS NULL AND grant_expires_at IS NULL)),
  CHECK (state <> 'settling' OR sealed_result IS NOT NULL),
  CHECK (sealed_result IS NULL OR state IN ('settling', 'completed', 'failed', 'cancelled'))
);

CREATE INDEX design_pilot_pending ON design_pilot_runs (workspace_id, project_id, request_id)
  WHERE state IN ('dispatching', 'running', 'unknown', 'cancelling', 'settling');
