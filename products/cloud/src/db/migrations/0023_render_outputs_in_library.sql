-- OPEND-6767: a finished cloud export is saved to the asset library as a `render` version that records the project
-- and the frozen project version it was rendered from; the export job is kept in the existing job_id column.
ALTER TABLE "asset_versions" ADD COLUMN IF NOT EXISTS "source_project_id" uuid;
--> statement-breakpoint
ALTER TABLE "asset_versions" ADD COLUMN IF NOT EXISTS "source_project_version_id" uuid;
--> statement-breakpoint
ALTER TABLE "asset_versions" DROP CONSTRAINT IF EXISTS "chk_asset_versions_source";
--> statement-breakpoint
ALTER TABLE "asset_versions" ADD CONSTRAINT "chk_asset_versions_source" CHECK ("asset_versions"."source" IN ('upload', 'generated', 'game', 'render'));
