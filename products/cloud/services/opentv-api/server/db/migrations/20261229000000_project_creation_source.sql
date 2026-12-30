-- Older writers omit the source. Leave unknown rows nullable so clients can
-- still identify empty legacy canvases from their local conversation bindings.
ALTER TABLE tv_projects
  ADD COLUMN IF NOT EXISTS creation_source text
  CHECK (creation_source IN ('home', 'tv'));

-- Only the home canvas bridge writes agentMedia import receipts. Do not
-- infer provenance from titles, project kinds, or ordinary media nodes.
UPDATE tv_projects p
SET creation_source = 'home'
WHERE p.creation_source IS NULL AND EXISTS (
  SELECT 1 FROM tv_canvases c
  WHERE c.workspace_id = p.workspace_id AND c.project_id = p.project_id
    AND c.graph->'agentMedia'->0->>'nodeId' IS NOT NULL
    AND c.graph->'agentMedia'->0->>'key' IS NOT NULL
);
