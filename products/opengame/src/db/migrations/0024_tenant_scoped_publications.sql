ALTER TABLE "game_web_publications" DROP CONSTRAINT IF EXISTS "game_web_publications_game_id_target_kind_unique";
--> statement-breakpoint
ALTER TABLE "game_web_publications" ADD CONSTRAINT "game_web_publications_workspace_owner_game_target_unique" UNIQUE("workspace_id", "owner_id", "game_id", "target_kind");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_game_web_publications_game_target" ON "game_web_publications" ("game_id", "target_kind");
--> statement-breakpoint
-- Keep existing (workspace_id, game_id) unique constraint on wechat_publish_states through this release
-- so older replicas running ON CONFLICT (workspace_id, game_id) continue working during rolling deploys;
-- drop the legacy constraint in a follow-up migration once all replicas target (workspace_id, owner_id, game_id).
ALTER TABLE "wechat_publish_states" ADD CONSTRAINT "wechat_publish_states_workspace_owner_game_unique" UNIQUE("workspace_id", "owner_id", "game_id");
