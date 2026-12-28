-- A failed attempt must release every partial lock before retrying, regardless of writer order.
DO $lock$
DECLARE
  deadline timestamptz := clock_timestamp() + interval '5 seconds';
  target text;
BEGIN
  LOOP
    BEGIN
      FOREACH target IN ARRAY ARRAY['assets', 'asset_versions', 'upload_tickets', 'library_quota_ledger', 'workspaces'] LOOP
        IF to_regclass('public.' || target) IS NOT NULL THEN
          EXECUTE format('LOCK TABLE public.%I IN SHARE ROW EXCLUSIVE MODE NOWAIT', target);
        END IF;
      END LOOP;
      FOREACH target IN ARRAY ARRAY['library_quota_reservations'] LOOP
        IF to_regclass('public.' || target) IS NOT NULL THEN
          EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE NOWAIT', target);
        END IF;
      END LOOP;
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      IF clock_timestamp() >= deadline THEN RAISE; END IF;
    END;
    PERFORM pg_sleep(0.010);
  END LOOP;
END;
$lock$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "library_quota_ledger" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "asset_id" uuid,
  "asset_version_id" uuid,
  "size_bytes" bigint NOT NULL,
  "state" varchar(16) NOT NULL,
  "shelf_project_id" text,
  "shelf_path" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "chk_library_quota_ledger_state" CHECK ("state" IN ('active', 'trash', 'pending_delete', 'released')),
  CONSTRAINT "chk_library_quota_ledger_size_nonneg" CHECK ("size_bytes" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_library_quota_ledger_version" ON "library_quota_ledger" ("asset_version_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_library_quota_ledger_workspace_state" ON "library_quota_ledger" ("workspace_id", "state");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_library_quota_ledger_asset" ON "library_quota_ledger" ("workspace_id", "asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_library_quota_ledger_live_asset" ON "library_quota_ledger" ("asset_id") WHERE "state" IN ('active', 'trash');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_library_quota_ledger_live_shelf" ON "library_quota_ledger" ("workspace_id", "shelf_project_id", "shelf_path") WHERE "state" IN ('active', 'trash');
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "library_quota_reservations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "request_id" varchar(160) NOT NULL,
  "job_id" uuid,
  "reserved_bytes" bigint NOT NULL,
  "quota_limit_bytes" bigint,
  "state" varchar(16) DEFAULT 'active' NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "chk_library_quota_reservations_state" CHECK ("state" IN ('active', 'committed', 'released', 'expired')),
  CONSTRAINT "chk_library_quota_reservations_size_nonneg" CHECK ("reserved_bytes" >= 0)
);
--> statement-breakpoint
ALTER TABLE "library_quota_reservations" ADD COLUMN IF NOT EXISTS "quota_limit_bytes" bigint;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_library_quota_reservations_request" ON "library_quota_reservations" ("workspace_id", "request_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_library_quota_reservations_held" ON "library_quota_reservations" ("workspace_id", "state", "expires_at");
--> statement-breakpoint
-- Ledger sync is done by triggers so that every write path (upload commit, generation, URL import, library copy, Shelf
-- index, soft delete/restore, permanent delete) stays consistent without each caller having to remember it.
CREATE OR REPLACE FUNCTION "library_quota_sync_version_insert"() RETURNS trigger AS $$
BEGIN
  IF NEW."shelf_project_id" IS NOT NULL AND NEW."shelf_path" IS NOT NULL THEN
    UPDATE "library_quota_ledger" SET "state" = 'released', "updated_at" = now()
    WHERE "workspace_id" = NEW."workspace_id"
      AND "shelf_project_id" = NEW."shelf_project_id"
      AND "shelf_path" = NEW."shelf_path"
      AND "asset_version_id" <> NEW."id"
      AND "state" IN ('active', 'trash');
  END IF;
  INSERT INTO "library_quota_ledger" ("workspace_id", "asset_id", "asset_version_id", "size_bytes", "state", "shelf_project_id", "shelf_path")
  VALUES (
    NEW."workspace_id", NEW."asset_id", NEW."id", NEW."size_bytes",
    CASE WHEN EXISTS (SELECT 1 FROM "assets" a WHERE a."id" = NEW."asset_id" AND a."trashed") THEN 'trash' ELSE 'active' END,
    NEW."shelf_project_id", NEW."shelf_path"
  )
  ON CONFLICT ("asset_version_id") DO UPDATE
    SET "size_bytes" = EXCLUDED."size_bytes", "state" = EXCLUDED."state", "updated_at" = now();
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "trg_library_quota_version_insert" AFTER INSERT ON "asset_versions"
  FOR EACH ROW EXECUTE FUNCTION "library_quota_sync_version_insert"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "library_quota_sync_version_update"() RETURNS trigger AS $$
BEGIN
  UPDATE "library_quota_ledger"
  SET "size_bytes" = NEW."size_bytes", "shelf_project_id" = NEW."shelf_project_id", "shelf_path" = NEW."shelf_path", "updated_at" = now()
  WHERE "asset_version_id" = NEW."id" AND "state" IN ('active', 'trash');
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "trg_library_quota_version_update" AFTER UPDATE OF "size_bytes", "shelf_project_id", "shelf_path" ON "asset_versions"
  FOR EACH ROW EXECUTE FUNCTION "library_quota_sync_version_update"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "library_quota_sync_version_delete"() RETURNS trigger AS $$
BEGIN
  UPDATE "library_quota_ledger" SET "state" = 'released', "updated_at" = now()
  WHERE "asset_version_id" = OLD."id" AND "state" IN ('active', 'trash');
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "trg_library_quota_version_delete" AFTER DELETE ON "asset_versions"
  FOR EACH ROW EXECUTE FUNCTION "library_quota_sync_version_delete"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "library_quota_sync_asset_trashed"() RETURNS trigger AS $$
BEGIN
  UPDATE "library_quota_ledger"
  SET "state" = CASE WHEN NEW."trashed" THEN 'trash' ELSE 'active' END, "updated_at" = now()
  WHERE "asset_id" = NEW."id" AND "state" IN ('active', 'trash');
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "trg_library_quota_asset_trashed" AFTER UPDATE OF "trashed" ON "assets"
  FOR EACH ROW WHEN (OLD."trashed" IS DISTINCT FROM NEW."trashed") EXECUTE FUNCTION "library_quota_sync_asset_trashed"();
--> statement-breakpoint
-- An upload ticket's capacity hold ends with the ticket: `committed` consumes it (the bytes are now in the ledger),
-- `failed` / `expired` release it.
CREATE OR REPLACE FUNCTION "library_quota_sync_upload_ticket"() RETURNS trigger AS $$
BEGIN
  UPDATE "library_quota_reservations"
  SET "state" = CASE WHEN NEW."state" = 'committed' THEN 'committed' ELSE 'released' END, "updated_at" = now()
  WHERE "workspace_id" = NEW."workspace_id" AND "request_id" = 'upload:' || NEW."id"::text AND "state" = 'active';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "trg_library_quota_upload_ticket" AFTER UPDATE OF "state" ON "upload_tickets"
  FOR EACH ROW WHEN (NEW."state" IN ('committed', 'failed', 'expired') AND OLD."state" IS DISTINCT FROM NEW."state")
  EXECUTE FUNCTION "library_quota_sync_upload_ticket"();
