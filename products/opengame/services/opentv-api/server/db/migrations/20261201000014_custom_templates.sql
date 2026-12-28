CREATE TABLE IF NOT EXISTS tv_custom_templates (
  workspace_id text NOT NULL,
  template_id text NOT NULL CHECK (template_id ~ '^[\w-]{1,128}$'),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'custom',
  aspect_ratio text NOT NULL DEFAULT '9:16',
  tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  node_count integer NOT NULL DEFAULT 0 CHECK (node_count >= 0),
  preview_nodes jsonb NOT NULL DEFAULT '[]'::jsonb,
  nodes jsonb NOT NULL DEFAULT '[]'::jsonb,
  edges jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_project_id text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, template_id)
);

CREATE INDEX IF NOT EXISTS tv_custom_templates_ws_created_idx
  ON tv_custom_templates (workspace_id, created_at DESC);
