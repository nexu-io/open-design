-- Add unified workspace resource visibility column to tv_projects (OPEND-8266).
ALTER TABLE tv_projects
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'team';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_tv_projects_visibility'
  ) THEN
    ALTER TABLE tv_projects
      ADD CONSTRAINT chk_tv_projects_visibility
      CHECK (visibility IN ('private', 'team'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS tv_projects_workspace_visibility
  ON tv_projects (workspace_id, visibility, created_at DESC);
