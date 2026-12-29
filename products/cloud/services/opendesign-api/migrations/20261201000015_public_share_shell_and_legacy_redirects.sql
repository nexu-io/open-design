-- Route A-1: 1:1 public share shell, isolated share-auth OIDC sessions,
-- monotonic comment sequencing for share incremental sync, and legacy
-- `/artifact/:projectId/:slug` -> `/s/:publicToken` redirect mappings.

ALTER TABLE design_publications
  ADD COLUMN IF NOT EXISTS stop_reason TEXT,
  ADD COLUMN IF NOT EXISTS legacy_project_id TEXT,
  ADD COLUMN IF NOT EXISTS legacy_slug TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS design_publications_legacy_redirect_idx
  ON design_publications (legacy_project_id, legacy_slug)
  WHERE legacy_project_id IS NOT NULL AND legacy_slug IS NOT NULL;

ALTER TABLE design_project_comments
  ADD COLUMN IF NOT EXISTS seq BIGSERIAL NOT NULL,
  ADD COLUMN IF NOT EXISTS anchored_generation INTEGER,
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'editor',
  ADD COLUMN IF NOT EXISTS author_avatar_url TEXT;

ALTER TABLE design_project_comments
  DROP CONSTRAINT IF EXISTS design_project_comments_source_check;

ALTER TABLE design_project_comments
  ADD CONSTRAINT design_project_comments_source_check
  CHECK (source IN ('editor', 'public_share', 'legacy_import'));

CREATE INDEX IF NOT EXISTS design_comments_project_seq_idx
  ON design_project_comments (project_id, seq ASC);

CREATE TABLE IF NOT EXISTS share_auth_transactions (
  id_hash TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  return_to TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS share_auth_transactions_expires_idx
  ON share_auth_transactions (expires_at);

CREATE TABLE IF NOT EXISTS share_auth_sessions (
  id_hash TEXT PRIMARY KEY,
  app_user_id TEXT NOT NULL,
  auth_user_id TEXT NOT NULL,
  display_name TEXT,
  avatar_url TEXT,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  absolute_expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS share_auth_sessions_expires_idx
  ON share_auth_sessions (absolute_expires_at);

CREATE INDEX IF NOT EXISTS share_auth_sessions_user_idx
  ON share_auth_sessions (app_user_id);
