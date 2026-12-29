-- Only rewrite manifests with a legacy Shelf reference. Preserve array order,
-- unrelated metadata and the publication generation, including on retries.
UPDATE design_project_versions
SET files_manifest = (
  SELECT jsonb_agg(
    CASE WHEN item->>'blobSha256' ~ '^"?sha256:[0-9a-fA-F]{64}"?$'
      THEN jsonb_set(item, '{blobSha256}', to_jsonb(lower(substring(item->>'blobSha256' FROM '[0-9a-fA-F]{64}'))))
      ELSE item
    END ORDER BY position
  )
  FROM jsonb_array_elements(files_manifest) WITH ORDINALITY AS files(item, position)
)
WHERE files_manifest::text LIKE '%sha256:%'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(files_manifest) AS item
    WHERE item->>'blobSha256' ~ '^"?sha256:[0-9a-fA-F]{64}"?$'
  );

UPDATE design_publications
SET files_manifest = (
  SELECT jsonb_agg(
    CASE WHEN item->>'blobSha256' ~ '^"?sha256:[0-9a-fA-F]{64}"?$'
      THEN jsonb_set(item, '{blobSha256}', to_jsonb(lower(substring(item->>'blobSha256' FROM '[0-9a-fA-F]{64}'))))
      ELSE item
    END ORDER BY position
  )
  FROM jsonb_array_elements(files_manifest) WITH ORDINALITY AS files(item, position)
)
WHERE files_manifest::text LIKE '%sha256:%'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(files_manifest) AS item
    WHERE item->>'blobSha256' ~ '^"?sha256:[0-9a-fA-F]{64}"?$'
  );
