-- Domain 1 (OPEND-7301): extend independent comment table with pending_review lifecycle
-- and viewport PNG snapshot storage for cloud preview & stale-anchor preservation.
ALTER TABLE design_project_comments
  DROP CONSTRAINT IF EXISTS design_project_comments_status_check;

ALTER TABLE design_project_comments
  ADD CONSTRAINT design_project_comments_status_check
  CHECK (status IN ('open', 'pending_review', 'resolved'));

ALTER TABLE design_project_comments
  ADD COLUMN IF NOT EXISTS preview_png BYTEA;

CREATE INDEX IF NOT EXISTS design_comments_project_status
  ON design_project_comments (project_id, status, created_at ASC);
