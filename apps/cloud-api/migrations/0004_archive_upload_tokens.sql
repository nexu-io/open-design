CREATE TABLE IF NOT EXISTS design_archive_upload_tokens (
  token_sha256 TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  owner_member_id TEXT NOT NULL,
  app_user_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_design_archive_upload_tokens_member
  ON design_archive_upload_tokens (workspace_id, owner_member_id)
  WHERE revoked_at IS NULL;
