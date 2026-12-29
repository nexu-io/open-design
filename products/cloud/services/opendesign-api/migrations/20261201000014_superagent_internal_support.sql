-- Additive support for Contract 2 (SuperAgent internal HTTP API) in opendesign-api.
-- Preserves all 0001-0013 tables and constraints cleanly; zero runtime lazy migrations.

ALTER TABLE design_projects
  ADD COLUMN IF NOT EXISTS scenario TEXT NOT NULL DEFAULT 'prototype',
  ADD COLUMN IF NOT EXISTS design_system_id TEXT,
  ADD COLUMN IF NOT EXISTS origin_source TEXT NOT NULL DEFAULT 'blank',
  ADD COLUMN IF NOT EXISTS exports_shelf_project_id TEXT;

ALTER TABLE design_project_versions
  ADD COLUMN IF NOT EXISTS prompt TEXT;

CREATE TABLE IF NOT EXISTS design_superagent_receipts (
  workspace_id TEXT NOT NULL,
  owner_app_user_id TEXT NOT NULL,
  receipt_key TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, owner_app_user_id, receipt_key)
);

CREATE TABLE IF NOT EXISTS design_superagent_exports (
  export_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES design_projects(project_id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  owner_app_user_id TEXT NOT NULL,
  format TEXT NOT NULL,
  shelf_project_id TEXT NOT NULL,
  shelf_path TEXT NOT NULL,
  shelf_revision TEXT NOT NULL,
  record JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS design_superagent_exports_latest
  ON design_superagent_exports (project_id, format, created_at DESC);
