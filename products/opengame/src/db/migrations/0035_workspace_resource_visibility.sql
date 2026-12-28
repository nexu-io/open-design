ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "visibility" varchar(16) DEFAULT 'team' NOT NULL;
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "owner_member_id" varchar(128);
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint WHERE conname = 'chk_projects_visibility'
	) THEN
		ALTER TABLE "projects" ADD CONSTRAINT "chk_projects_visibility" CHECK ("projects"."visibility" IN ('private', 'team'));
	END IF;
END $$;
--> statement-breakpoint
UPDATE "projects" AS p
SET "visibility" = 'private'
FROM "workspaces" AS w
WHERE p."workspace_id" = w."id"
	AND w."workspace_type" <> 'team'
	AND p."visibility" <> 'private';
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN IF NOT EXISTS "owner_user_id" uuid;
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN IF NOT EXISTS "owner_member_id" varchar(128);
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN IF NOT EXISTS "visibility" varchar(16) DEFAULT 'team' NOT NULL;
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint WHERE conname = 'assets_owner_user_id_users_id_fk'
	) THEN
		ALTER TABLE "assets" ADD CONSTRAINT "assets_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint WHERE conname = 'chk_assets_visibility'
	) THEN
		ALTER TABLE "assets" ADD CONSTRAINT "chk_assets_visibility" CHECK ("assets"."visibility" IN ('private', 'team'));
	END IF;
END $$;
--> statement-breakpoint
UPDATE "assets" AS a
SET "visibility" = 'private'
FROM "workspaces" AS w
WHERE a."workspace_id" = w."id"
	AND w."workspace_type" <> 'team'
	AND a."visibility" <> 'private';
--> statement-breakpoint
-- Best-effort backfill of legacy assets.owner_user_id from personal workspace owner, upload tickets,
-- exported Motion projects, and unique game authors (OPEND-8266 review #02).
UPDATE "assets" AS a
SET "owner_user_id" = w."owner_user_id"
FROM "workspaces" AS w
WHERE a."workspace_id" = w."id"
	AND w."workspace_type" <> 'team'
	AND a."owner_user_id" IS NULL
	AND w."owner_user_id" IS NOT NULL;
--> statement-breakpoint
UPDATE "assets" AS a
SET "owner_user_id" = src."user_id"
FROM (
	SELECT DISTINCT ON (av."asset_id")
		av."asset_id",
		ut."user_id"
	FROM "asset_versions" AS av
	JOIN "upload_tickets" AS ut
		ON ut."workspace_id" = av."workspace_id"
		AND (ut."target_asset_id" = av."asset_id" OR (ut."result_payload"->>'assetId') = av."asset_id"::text)
	WHERE ut."user_id" IS NOT NULL
	ORDER BY av."asset_id", av."created_at" ASC
) AS src
WHERE a."id" = src."asset_id"
	AND a."owner_user_id" IS NULL;
--> statement-breakpoint
UPDATE "assets" AS a
SET "owner_user_id" = src."owner_user_id"
FROM (
	SELECT DISTINCT ON (av."asset_id")
		av."asset_id",
		p."owner_user_id"
	FROM "asset_versions" AS av
	JOIN "projects" AS p
		ON p."workspace_id" = av."workspace_id"
		AND p."id" = av."source_project_id"
	WHERE p."owner_user_id" IS NOT NULL
	ORDER BY av."asset_id", av."created_at" ASC
) AS src
WHERE a."id" = src."asset_id"
	AND a."owner_user_id" IS NULL;
--> statement-breakpoint
UPDATE "assets" AS a
SET "owner_user_id" = src."user_id"
FROM (
	SELECT DISTINCT ON (av."asset_id")
		av."asset_id",
		g."user_id"
	FROM "asset_versions" AS av
	JOIN (
		SELECT "workspace_id", "game_id", MIN("user_id"::text)::uuid AS "user_id"
		FROM "games"
		GROUP BY "workspace_id", "game_id"
		HAVING COUNT(DISTINCT "user_id") = 1
	) AS g
		ON g."workspace_id" = av."workspace_id"
		AND g."game_id" = av."source_game_id"
	WHERE av."source_game_id" IS NOT NULL
	ORDER BY av."asset_id", av."created_at" ASC
) AS src
WHERE a."id" = src."asset_id"
	AND a."owner_user_id" IS NULL;
--> statement-breakpoint
-- Historical games were isolated per (workspace_id, user_id); keep the DB default 'private' so
-- legacy team games and writes from older rolling-deploy pods never leak to teammates (OPEND-8266 review #10).
-- New app code explicitly writes visibility = 'team' for newly created team-workspace games.
ALTER TABLE "games" ADD COLUMN IF NOT EXISTS "visibility" varchar(16) DEFAULT 'private' NOT NULL;
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN IF NOT EXISTS "owner_member_id" varchar(128);
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint WHERE conname = 'chk_games_visibility'
	) THEN
		ALTER TABLE "games" ADD CONSTRAINT "chk_games_visibility" CHECK ("games"."visibility" IN ('private', 'team'));
	END IF;
END $$;
--> statement-breakpoint
UPDATE "games" AS g
SET "visibility" = 'private'
FROM "workspaces" AS w
WHERE g."workspace_id" = w."id"
	AND w."workspace_type" <> 'team'
	AND g."visibility" <> 'private';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_games_workspace_visibility" ON "games" USING btree ("workspace_id","visibility","game_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_games_workspace_game_team" ON "games" USING btree ("workspace_id","game_id") WHERE "visibility" = 'team';
