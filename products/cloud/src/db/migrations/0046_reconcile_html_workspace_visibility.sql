-- The HTML fork recorded submissions at the cloud visibility timestamp.
-- Only replay cloud 0035 for that history (or an HTML-first upgrade) without
-- visibility. Never update ownership or visibility on an existing cloud schema.
-- Both forks already have workflow apps from main 0034 or cloud 0036.
DO $visibility$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM drizzle.__drizzle_migrations
    WHERE created_at IN (1798617600000, 1798790400000)
      AND hash = '01c68f4944af0931e7dcf3c6f2b8f752139777889d04d423ae72a91469120ab1'
  ) OR EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'games' AND column_name = 'visibility'
  ) THEN
    RETURN;
  END IF;

  ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "visibility" varchar(16) DEFAULT 'team' NOT NULL;
  ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "owner_member_id" varchar(128);
  DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'chk_projects_visibility'
    ) THEN
      ALTER TABLE "projects" ADD CONSTRAINT "chk_projects_visibility" CHECK ("projects"."visibility" IN ('private', 'team'));
    END IF;
  END $$;
  UPDATE "projects" AS p
  SET "visibility" = 'private'
  FROM "workspaces" AS w
  WHERE p."workspace_id" = w."id"
    AND w."workspace_type" <> 'team'
    AND p."visibility" <> 'private';
  ALTER TABLE "assets" ADD COLUMN IF NOT EXISTS "owner_user_id" uuid;
  ALTER TABLE "assets" ADD COLUMN IF NOT EXISTS "owner_member_id" varchar(128);
  ALTER TABLE "assets" ADD COLUMN IF NOT EXISTS "visibility" varchar(16) DEFAULT 'team' NOT NULL;
  DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'assets_owner_user_id_users_id_fk'
    ) THEN
      ALTER TABLE "assets" ADD CONSTRAINT "assets_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
    END IF;
  END $$;
  DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'chk_assets_visibility'
    ) THEN
      ALTER TABLE "assets" ADD CONSTRAINT "chk_assets_visibility" CHECK ("assets"."visibility" IN ('private', 'team'));
    END IF;
  END $$;
  UPDATE "assets" AS a
  SET "visibility" = 'private'
  FROM "workspaces" AS w
  WHERE a."workspace_id" = w."id"
    AND w."workspace_type" <> 'team'
    AND a."visibility" <> 'private';
  -- Best-effort backfill of legacy assets.owner_user_id from personal workspace owner, upload tickets,
  -- exported Motion projects, and unique game authors (OPEND-8266 review #02).
  UPDATE "assets" AS a
  SET "owner_user_id" = w."owner_user_id"
  FROM "workspaces" AS w
  WHERE a."workspace_id" = w."id"
    AND w."workspace_type" <> 'team'
    AND a."owner_user_id" IS NULL
    AND w."owner_user_id" IS NOT NULL;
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
  -- Historical games were isolated per (workspace_id, user_id); keep the DB default 'private' so
  -- legacy team games and writes from older rolling-deploy pods never leak to teammates (OPEND-8266 review #10).
  -- New app code explicitly writes visibility = 'team' for newly created team-workspace games.
  ALTER TABLE "games" ADD COLUMN IF NOT EXISTS "visibility" varchar(16) DEFAULT 'private' NOT NULL;
  ALTER TABLE "games" ADD COLUMN IF NOT EXISTS "owner_member_id" varchar(128);
  DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'chk_games_visibility'
    ) THEN
      ALTER TABLE "games" ADD CONSTRAINT "chk_games_visibility" CHECK ("games"."visibility" IN ('private', 'team'));
    END IF;
  END $$;
  UPDATE "games" AS g
  SET "visibility" = 'private'
  FROM "workspaces" AS w
  WHERE g."workspace_id" = w."id"
    AND w."workspace_type" <> 'team'
    AND g."visibility" <> 'private';
  CREATE INDEX IF NOT EXISTS "idx_games_workspace_visibility" ON "games" USING btree ("workspace_id","visibility","game_id");
  CREATE UNIQUE INDEX IF NOT EXISTS "uq_games_workspace_game_team" ON "games" USING btree ("workspace_id","game_id") WHERE "visibility" = 'team';
END
$visibility$;
