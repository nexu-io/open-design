-- Persist verified blob MIME type and per-upload/per-asset filename and MIME metadata
-- so uploaded media (such as MP4 videos) retains its real type and original filename
-- across upload commit, asset listing, presigned S3 playback, and legacy recovery (OPEND-9146).
ALTER TABLE tv_workspace_blobs
  ADD COLUMN IF NOT EXISTS mime_type text;

ALTER TABLE tv_upload_sessions
  ADD COLUMN IF NOT EXISTS filename text,
  ADD COLUMN IF NOT EXISTS mime_type text;

ALTER TABLE tv_project_assets
  ADD COLUMN IF NOT EXISTS filename text,
  ADD COLUMN IF NOT EXISTS mime_type text;
