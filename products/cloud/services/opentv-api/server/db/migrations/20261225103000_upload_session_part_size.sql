-- Persist the multipart part size chosen at upload init so commit validates
-- in-flight sessions against their original plan across OPENTV_UPLOAD_PART_BYTES
-- changes and rolling deployments (OPEND-9104).
ALTER TABLE tv_upload_sessions
  ADD COLUMN IF NOT EXISTS part_size_bytes bigint
  CHECK (part_size_bytes IS NULL OR part_size_bytes > 0);
