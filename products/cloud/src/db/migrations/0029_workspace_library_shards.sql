ALTER TABLE "workspaces"
  ADD COLUMN IF NOT EXISTS "library_shelf_shard_project_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
UPDATE "workspaces"
SET "library_shelf_shard_project_ids" = jsonb_build_array("library_shelf_project_id")
WHERE "library_shelf_project_id" IS NOT NULL
  AND "library_shelf_project_id" <> ''
  AND "library_shelf_shard_project_ids" = '[]'::jsonb;
