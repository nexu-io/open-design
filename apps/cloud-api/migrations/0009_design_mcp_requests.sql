-- One durable write fence per project, including after a crash or a feature shutdown.
-- v1 is exclusively for mcp / design_write_entry / project.write with an MCP credential.
CREATE TABLE design_mcp_requests (
  project_id TEXT NOT NULL REFERENCES design_projects(project_id) ON DELETE CASCADE,
  request_key TEXT NOT NULL CHECK (length(request_key) = 71 AND substr(request_key,1,7) = 'mcp-v1-'),
  request_id TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  credential_revision TEXT NOT NULL,
  auth_user_id TEXT NOT NULL,
  app_user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  workspace_member_id TEXT NOT NULL,
  shelf_project_id TEXT NOT NULL,
  expected_revision BIGINT NOT NULL CHECK (expected_revision >= 0),
  base_version_id TEXT,
  payload_sha256 TEXT NOT NULL CHECK (length(payload_sha256) = 64),
  entry_path TEXT NOT NULL,
  entry_sha256 TEXT NOT NULL CHECK (length(entry_sha256) = 64),
  entry_bytes INTEGER NOT NULL CHECK (entry_bytes BETWEEN 1 AND 262144),
  state TEXT NOT NULL CHECK (state IN ('acquired','recovering','completed','not_applied','unknown','committed')),
  generation BIGINT NOT NULL DEFAULT 1 CHECK (generation > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  design_revision BIGINT NOT NULL CHECK (design_revision >= 0),
  design_version_id TEXT,
  shelf_revision BIGINT CHECK (shelf_revision > 0),
  failure_code TEXT,
  -- Only a trusted, independent reconciler can attest to the original receipt,
  -- physical head and guaranteed replay window. No HTTP input populates these.
  verified_key TEXT,
  verified_payload TEXT,
  verified_generation BIGINT,
  verified_head BIGINT,
  replay_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, request_key),
  UNIQUE (project_id, request_id),
  CHECK (state <> 'completed' OR (design_version_id IS NOT NULL AND shelf_revision IS NOT NULL
    AND design_revision = shelf_revision AND shelf_revision - 1 = expected_revision)),
  CHECK (state <> 'committed' OR shelf_revision IS NOT NULL),
  CHECK ((verified_key IS NULL AND verified_payload IS NULL AND verified_generation IS NULL
      AND verified_head IS NULL AND replay_until IS NULL) OR
    (verified_key IS NOT NULL AND verified_key = request_key
      AND verified_payload IS NOT NULL AND verified_payload = payload_sha256
      AND verified_generation IS NOT NULL AND verified_generation = generation
      AND verified_head IS NOT NULL AND verified_head > 0 AND replay_until IS NOT NULL))
);

CREATE UNIQUE INDEX design_mcp_pending_project ON design_mcp_requests (project_id)
  WHERE state NOT IN ('not_applied','completed');

CREATE UNIQUE INDEX design_mcp_receipt ON design_mcp_requests (project_id, shelf_revision)
  WHERE state = 'completed';
