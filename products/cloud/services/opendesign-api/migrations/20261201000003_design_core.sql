CREATE TABLE design_projects (
  project_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  owner_app_user_id TEXT NOT NULL,
  owner_member_id TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK (visibility IN ('private', 'team')),
  project_mode TEXT NOT NULL DEFAULT 'editable' CHECK (project_mode IN ('editable', 'archived')),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  template_id TEXT,
  entry_path TEXT NOT NULL DEFAULT 'index.html',
  shelf_project_id TEXT NOT NULL UNIQUE,
  shelf_scope_path TEXT NOT NULL,
  head_revision BIGINT NOT NULL CHECK (head_revision >= 0),
  current_version_id TEXT,
  forked_from_project_id TEXT,
  forked_from_workspace_id TEXT,
  forked_from_revision BIGINT,
  source_archive_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX design_projects_workspace_recent ON design_projects
  (workspace_id, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX design_projects_owner_recent ON design_projects
  (workspace_id, owner_member_id, updated_at DESC) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX design_projects_archive ON design_projects
  (workspace_id, owner_member_id, source_archive_key)
  WHERE source_archive_key IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE design_project_versions (
  version_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES design_projects(project_id) ON DELETE CASCADE,
  shelf_revision BIGINT NOT NULL CHECK (shelf_revision >= 1),
  source TEXT NOT NULL CHECK (source IN ('init', 'manual', 'visual', 'agent', 'restore', 'fork', 'import')),
  label TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  restored_from_version_id TEXT REFERENCES design_project_versions(version_id) ON DELETE SET NULL,
  request_id TEXT,
  created_by_app_user_id TEXT NOT NULL,
  created_by_member_id TEXT NOT NULL,
  files_manifest JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, shelf_revision)
);

CREATE UNIQUE INDEX design_versions_request ON design_project_versions
  (project_id, request_id) WHERE request_id IS NOT NULL;
CREATE INDEX design_versions_recent ON design_project_versions (project_id, created_at DESC);

CREATE TABLE design_project_comments (
  comment_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES design_projects(project_id) ON DELETE CASCADE,
  author_app_user_id TEXT NOT NULL,
  author_member_id TEXT NOT NULL,
  author_display_name TEXT NOT NULL DEFAULT '',
  file_path TEXT NOT NULL DEFAULT 'index.html',
  anchor JSONB NOT NULL DEFAULT '{}'::jsonb,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  shelf_revision BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX design_comments_chronological ON design_project_comments (project_id, created_at ASC);

CREATE TABLE design_publications (
  publication_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL UNIQUE REFERENCES design_projects(project_id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  owner_member_id TEXT NOT NULL,
  public_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('active', 'stopped')),
  generation INTEGER NOT NULL CHECK (generation >= 1),
  title TEXT NOT NULL,
  entry_path TEXT NOT NULL DEFAULT 'index.html',
  source_version_id TEXT REFERENCES design_project_versions(version_id) ON DELETE SET NULL,
  source_revision BIGINT NOT NULL,
  snapshot_shelf_project_id TEXT NOT NULL,
  files_manifest JSONB NOT NULL DEFAULT '[]'::jsonb,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  stopped_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX design_publications_active ON design_publications (public_token) WHERE status = 'active';
