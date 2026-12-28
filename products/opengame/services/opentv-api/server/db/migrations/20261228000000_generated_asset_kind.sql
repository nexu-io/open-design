-- NULL keeps existing uploads and older workers compatible. A generated kind
-- records both provenance and modality independently of canvas references.
ALTER TABLE tv_project_assets
  ADD COLUMN IF NOT EXISTS generated_kind text
  CHECK (generated_kind IN ('image', 'audio', 'video'));
