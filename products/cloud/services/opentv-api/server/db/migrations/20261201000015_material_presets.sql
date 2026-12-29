-- OPEND-8407: Workspace-isolated custom Material Square presets (characters, styles, palettes,
-- compositions, rhythms, camera presets) persisted cleanly alongside binary tv_materials.
CREATE TABLE IF NOT EXISTS tv_material_presets (
  workspace_id text NOT NULL,
  preset_id text NOT NULL,
  category text NOT NULL CHECK (category IN ('character', 'style', 'palette', 'composition', 'rhythm', 'camera')),
  name text NOT NULL,
  name_en text NOT NULL,
  description text NOT NULL DEFAULT '',
  prompt_snippet text NOT NULL,
  tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  aspect_hint text,
  swatch_colors jsonb,
  thumbnail_svg text,
  character_sheet jsonb,
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, preset_id)
);

CREATE INDEX IF NOT EXISTS tv_material_presets_ws_cat_idx
  ON tv_material_presets (workspace_id, category, created_at DESC);
