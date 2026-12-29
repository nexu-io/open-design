CREATE TABLE IF NOT EXISTS tv_workspace_blobs (
  workspace_id text NOT NULL CHECK (workspace_id ~ '^[a-zA-Z0-9_-]+$'),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  s3_key text NOT NULL CHECK (s3_key = 'ws/' || workspace_id || '/blobs/' || sha256),
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  ref_count bigint NOT NULL DEFAULT 0 CHECK (ref_count >= 0),
  unreferenced_at timestamptz DEFAULT now(),
  PRIMARY KEY (workspace_id, sha256)
);
CREATE INDEX IF NOT EXISTS tv_blob_gc ON tv_workspace_blobs(unreferenced_at) WHERE ref_count = 0;

CREATE TABLE IF NOT EXISTS tv_upload_sessions (
  workspace_id text NOT NULL,
  upload_id text NOT NULL,
  project_id text,
  member_id text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  expected_sha256 text CHECK (expected_sha256 IS NULL OR
    (size_bytes < 20971520 AND expected_sha256 ~ '^[0-9a-f]{64}$')),
  multipart_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, upload_id),
  FOREIGN KEY (workspace_id, project_id) REFERENCES tv_projects ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tv_project_assets (
  workspace_id text NOT NULL,
  project_id text NOT NULL,
  asset_id text NOT NULL,
  blob_sha256 text,
  remote_cdn_url text CHECK (remote_cdn_url ~ '^https://[^/]+/'),
  PRIMARY KEY (workspace_id, project_id, asset_id),
  FOREIGN KEY (workspace_id, project_id) REFERENCES tv_projects ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, blob_sha256) REFERENCES tv_workspace_blobs,
  CHECK (blob_sha256 IS NOT NULL OR remote_cdn_url IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS tv_materials (
  workspace_id text NOT NULL,
  material_id text NOT NULL,
  blob_sha256 text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (workspace_id, material_id),
  FOREIGN KEY (workspace_id, blob_sha256) REFERENCES tv_workspace_blobs
);

CREATE OR REPLACE FUNCTION tv_blob_refs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.blob_sha256 IS NOT NULL THEN
    UPDATE tv_workspace_blobs SET ref_count = ref_count - 1,
      unreferenced_at = CASE WHEN ref_count = 1 THEN now() END
      WHERE workspace_id = OLD.workspace_id AND sha256 = OLD.blob_sha256;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.blob_sha256 IS NOT NULL THEN
    UPDATE tv_workspace_blobs SET ref_count = ref_count + 1, unreferenced_at = NULL
      WHERE workspace_id = NEW.workspace_id AND sha256 = NEW.blob_sha256;
  END IF;
  RETURN NULL;
END;
$$;
CREATE OR REPLACE TRIGGER tv_asset_refs AFTER INSERT OR UPDATE OF workspace_id, blob_sha256 OR DELETE
  ON tv_project_assets FOR EACH ROW EXECUTE FUNCTION tv_blob_refs();
CREATE OR REPLACE TRIGGER tv_material_refs AFTER INSERT OR UPDATE OF workspace_id, blob_sha256 OR DELETE
  ON tv_materials FOR EACH ROW EXECUTE FUNCTION tv_blob_refs();
