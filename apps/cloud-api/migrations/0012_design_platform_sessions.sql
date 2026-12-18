-- Mounted credentials are server-only. A revoked source session stays tombstoned.
CREATE TABLE design_platform_sessions (
  issuer TEXT NOT NULL,
  sid TEXT NOT NULL,
  id TEXT NOT NULL UNIQUE,
  credential_revision TEXT NOT NULL,
  auth_user_id TEXT,
  app_user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  workspace_member_id TEXT,
  platform_role TEXT NOT NULL,
  writable BOOLEAN NOT NULL,
  -- Accept out-of-order parallel requests within one binding only.
  valid_from_iat BIGINT NOT NULL DEFAULT 0,
  last_iat BIGINT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (issuer, sid),
  CHECK (revoked_at IS NOT NULL OR (auth_user_id IS NOT NULL AND workspace_member_id IS NOT NULL))
);

CREATE INDEX design_platform_member_idx ON design_platform_sessions (workspace_id, workspace_member_id)
  WHERE revoked_at IS NULL;
