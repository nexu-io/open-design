CREATE TABLE IF NOT EXISTS tv_mcp_credentials (
  credential_id text PRIMARY KEY,
  token_sha256 text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  credential_revision bigint NOT NULL DEFAULT 1 CHECK (credential_revision > 0),
  auth_user_id text NOT NULL,
  app_user_id text NOT NULL,
  workspace_id text NOT NULL,
  workspace_member_id text NOT NULL,
  project_id text NOT NULL,
  can_write boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT statement_timestamp() + interval '1 hour',
  revoked_at timestamptz,
  CHECK (expires_at = created_at + interval '1 hour'),
  FOREIGN KEY (workspace_id, project_id) REFERENCES tv_projects ON DELETE CASCADE
);

-- An issued secret cannot be rebound, upgraded or resurrected.
CREATE OR REPLACE FUNCTION tv_mcp_invalidate_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW IS DISTINCT FROM OLD THEN
    NEW.revoked_at := coalesce(OLD.revoked_at, clock_timestamp());
    NEW.credential_revision := OLD.credential_revision + (OLD.revoked_at IS NULL)::int;
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER tv_mcp_invalidate_binding BEFORE UPDATE ON tv_mcp_credentials
  FOR EACH ROW EXECUTE FUNCTION tv_mcp_invalidate_binding();

CREATE TABLE IF NOT EXISTS tv_mcp_requests (
  workspace_id text NOT NULL,
  project_id text NOT NULL,
  request_key text NOT NULL CHECK (request_key ~ '^mcp-v1-[0-9a-f]{64}$'),
  request_id text NOT NULL,
  credential_id text NOT NULL,
  credential_revision bigint NOT NULL,
  auth_user_id text NOT NULL,
  app_user_id text NOT NULL,
  workspace_member_id text NOT NULL,
  expected_revision bigint NOT NULL CHECK (expected_revision >= 0),
  payload_sha256 text NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  state text NOT NULL CHECK (state IN ('acquired','recovering','completed','not_applied','unknown','committed')),
  generation bigint NOT NULL DEFAULT 1 CHECK (generation > 0),
  expires_at timestamptz NOT NULL,
  receipt_revision bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, project_id, request_key),
  UNIQUE (workspace_id, project_id, request_id),
  FOREIGN KEY (workspace_id, project_id) REFERENCES tv_projects ON DELETE CASCADE,
  CHECK (state NOT IN ('completed','committed') OR
    (receipt_revision IS NOT NULL AND receipt_revision = expected_revision + 1))
);
CREATE UNIQUE INDEX IF NOT EXISTS tv_mcp_pending_project ON tv_mcp_requests(workspace_id, project_id)
  WHERE state NOT IN ('completed','not_applied');
CREATE UNIQUE INDEX IF NOT EXISTS tv_mcp_receipt ON tv_mcp_requests(workspace_id, project_id, receipt_revision)
  WHERE state = 'completed';

-- Costs are integers in the same smallest billing unit. Round down, never up.
CREATE TABLE IF NOT EXISTS tv_quote_confirmations (
  workspace_id text NOT NULL,
  quote_id text NOT NULL,
  project_id text NOT NULL,
  member_id text NOT NULL,
  baseline_cost bigint NOT NULL CHECK (baseline_cost >= 0),
  reserved_cost bigint NOT NULL DEFAULT 0 CHECK (reserved_cost BETWEEN 0 AND baseline_cost / 5),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, quote_id),
  FOREIGN KEY (workspace_id, project_id) REFERENCES tv_projects
);
