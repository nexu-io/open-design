-- Merged-site sign-in lineage: a merged-host session handed off from an application-host session records that root
-- session's id (and the root records its own), so either side's sign-out revokes both. Additive and nullable; only
-- written while APP_MERGED_SITE_ORIGIN is set. Rolling back the code leaves the column unused.
ALTER TABLE "auth_sessions" ADD COLUMN IF NOT EXISTS "lineage_root" uuid;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_auth_sessions_lineage_root" ON "auth_sessions" USING btree ("lineage_root") WHERE "lineage_root" IS NOT NULL;
