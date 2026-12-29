-- OPEND-8409: Persist activeCanvasId, aspectRatio, and kind directly on tv_projects so
-- project listings expose accurate metadata without expanding canvases and multi-canvas
-- tab switches survive reloads.
ALTER TABLE tv_projects
  ADD COLUMN IF NOT EXISTS active_canvas_id text,
  ADD COLUMN IF NOT EXISTS aspect_ratio text,
  ADD COLUMN IF NOT EXISTS kind text;

UPDATE tv_projects p
SET
  aspect_ratio = COALESCE(p.aspect_ratio, c.aspect_ratio),
  kind = COALESCE(p.kind, c.kind),
  active_canvas_id = COALESCE(p.active_canvas_id, c.canvas_id)
FROM (
  SELECT DISTINCT ON (workspace_id, project_id)
    workspace_id,
    project_id,
    canvas_id,
    NULLIF(TRIM(graph->>'aspectRatio'), '') AS aspect_ratio,
    NULLIF(TRIM(graph->>'projectKind'), '') AS kind
  FROM tv_canvases
  ORDER BY workspace_id, project_id, canvas_id
) c
WHERE p.workspace_id = c.workspace_id
  AND p.project_id = c.project_id
  AND (p.aspect_ratio IS NULL OR p.kind IS NULL OR p.active_canvas_id IS NULL);
