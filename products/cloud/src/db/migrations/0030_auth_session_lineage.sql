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
-- Merged-site sign-in lineage: a merged-host session handed off from an application-host session records that root
-- session's id (and the root records its own), so either side's sign-out revokes both. Additive and nullable; only
-- written while APP_MERGED_SITE_ORIGIN is set. Rolling back the code leaves the column unused.
ALTER TABLE "auth_sessions" ADD COLUMN IF NOT EXISTS "lineage_root" uuid;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_auth_sessions_lineage_root" ON "auth_sessions" USING btree ("lineage_root") WHERE "lineage_root" IS NOT NULL;
