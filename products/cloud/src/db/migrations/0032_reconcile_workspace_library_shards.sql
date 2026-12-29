-- A failed attempt must release every partial lock before retrying, regardless of writer order.
DO $lock$
DECLARE
  deadline timestamptz := clock_timestamp() + interval '5 seconds';
  target text;
BEGIN
  LOOP
    BEGIN
      FOREACH target IN ARRAY ARRAY['assets', 'asset_versions', 'upload_tickets', 'library_quota_ledger', 'users'] LOOP
        IF to_regclass('public.' || target) IS NOT NULL THEN
          EXECUTE format('LOCK TABLE public.%I IN SHARE ROW EXCLUSIVE MODE NOWAIT', target);
        END IF;
      END LOOP;
      FOREACH target IN ARRAY ARRAY['library_quota_reservations', 'auth_sessions', 'workspaces'] LOOP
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
-- The legacy site watermark skipped main 0029. Preserve any previously populated shard list.
ALTER TABLE "workspaces"
  ADD COLUMN IF NOT EXISTS "library_shelf_shard_project_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
UPDATE "workspaces"
SET "library_shelf_shard_project_ids" = jsonb_build_array("library_shelf_project_id")
WHERE "library_shelf_project_id" IS NOT NULL
  AND "library_shelf_project_id" <> ''
  AND "library_shelf_shard_project_ids" = '[]'::jsonb;
