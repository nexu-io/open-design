CREATE TABLE IF NOT EXISTS "game_user_interactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"workspace_id" uuid,
	"game_id" varchar(160) NOT NULL,
	"game_source" varchar(24) DEFAULT 'template' NOT NULL,
	"reaction" smallint DEFAULT 0 NOT NULL,
	"favorite" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_game_user_interactions_reaction" CHECK ("game_user_interactions"."reaction" IN (-1, 0, 1)),
	CONSTRAINT "chk_game_user_interactions_source" CHECK ("game_user_interactions"."game_source" IN ('template', 'community', 'mine', 'share'))
);
--> statement-breakpoint
-- Aggregate interaction counters deliberately start at 0 and are never backfilled from the legacy
-- bridge `.state.json` files: cloud OpenGame is pre-launch on diskless containers, so there are no
-- production cloud users whose existing totals would need to carry over. Only the aggregate row for a
-- game moves from here on, as likes, dislikes, favorites and plays arrive.
CREATE TABLE IF NOT EXISTS "game_interaction_stats" (
	"game_id" varchar(160) PRIMARY KEY NOT NULL,
	"game_source" varchar(24) DEFAULT 'template' NOT NULL,
	"likes_count" integer DEFAULT 0 NOT NULL,
	"dislikes_count" integer DEFAULT 0 NOT NULL,
	"favorites_count" integer DEFAULT 0 NOT NULL,
	"plays_count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_game_interaction_stats_likes" CHECK ("game_interaction_stats"."likes_count" >= 0),
	CONSTRAINT "chk_game_interaction_stats_dislikes" CHECK ("game_interaction_stats"."dislikes_count" >= 0),
	CONSTRAINT "chk_game_interaction_stats_favorites" CHECK ("game_interaction_stats"."favorites_count" >= 0),
	CONSTRAINT "chk_game_interaction_stats_plays" CHECK ("game_interaction_stats"."plays_count" >= 0),
	CONSTRAINT "chk_game_interaction_stats_source" CHECK ("game_interaction_stats"."game_source" IN ('template', 'community', 'mine', 'share'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "game_user_interactions" ADD CONSTRAINT "game_user_interactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "game_user_interactions" ADD CONSTRAINT "game_user_interactions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_game_user_interactions_user_game" ON "game_user_interactions" USING btree ("user_id","game_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_game_user_interactions_game" ON "game_user_interactions" USING btree ("game_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_game_user_interactions_workspace" ON "game_user_interactions" USING btree ("workspace_id");
