CREATE TABLE IF NOT EXISTS design_auth_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  auth_user_id TEXT NOT NULL,
  app_user_id TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  name TEXT,
  avatar_url TEXT,
  active_workspace_id TEXT,
  credential_revision TEXT NOT NULL,
  id_token TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS design_auth_sessions_app_user_idx ON design_auth_sessions (app_user_id);
CREATE INDEX IF NOT EXISTS design_auth_sessions_expiry_idx ON design_auth_sessions (expires_at);
