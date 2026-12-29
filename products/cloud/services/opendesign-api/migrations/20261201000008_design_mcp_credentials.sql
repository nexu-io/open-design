CREATE TABLE design_mcp_credentials (
  credential_id TEXT PRIMARY KEY,
  token_sha256 TEXT NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  credential_revision BIGINT NOT NULL DEFAULT 1 CHECK (credential_revision > 0),
  auth_user_id TEXT NOT NULL,
  app_user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  workspace_member_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES design_projects(project_id) ON DELETE CASCADE,
  -- Every PAT has read scope. Write can only be added at issuance.
  can_write BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp() + INTERVAL '1 hour',
  revoked_at TIMESTAMPTZ,
  CHECK (expires_at = created_at + INTERVAL '1 hour')
);

CREATE INDEX design_mcp_credentials_project ON design_mcp_credentials (project_id);
CREATE INDEX design_mcp_credentials_owner ON design_mcp_credentials
  (workspace_id, workspace_member_id, app_user_id, auth_user_id, project_id, created_at DESC);

-- Changes to a binding or scope must never repurpose an issued bearer.
CREATE FUNCTION design_mcp_invalidate_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.auth_user_id, NEW.app_user_id, NEW.workspace_id, NEW.workspace_member_id,
      NEW.project_id, NEW.credential_id, NEW.can_write, NEW.token_sha256)
     IS DISTINCT FROM
     (OLD.auth_user_id, OLD.app_user_id, OLD.workspace_id, OLD.workspace_member_id,
      OLD.project_id, OLD.credential_id, OLD.can_write, OLD.token_sha256)
     OR NEW.expires_at > OLD.expires_at OR NEW.credential_revision <> OLD.credential_revision
     OR NEW.revoked_at IS NOT NULL OR OLD.revoked_at IS NOT NULL THEN
    NEW.revoked_at := COALESCE(OLD.revoked_at, NEW.revoked_at, clock_timestamp());
    NEW.credential_revision := OLD.credential_revision + CASE WHEN OLD.revoked_at IS NULL THEN 1 ELSE 0 END;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER design_mcp_invalidate_binding BEFORE UPDATE ON design_mcp_credentials
  FOR EACH ROW EXECUTE FUNCTION design_mcp_invalidate_binding();
