-- Drain ticket writers without queuing new writes behind a busy migration.
DO $lock$
DECLARE
  deadline timestamptz := clock_timestamp() + interval '5 seconds';
BEGIN
  LOOP
    BEGIN
      LOCK TABLE "upload_tickets" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      IF clock_timestamp() >= deadline THEN RAISE; END IF;
    END;
    PERFORM pg_sleep(0.010);
  END LOOP;
END;
$lock$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "library_quota_sync_upload_ticket"() RETURNS trigger AS $$
BEGIN
  UPDATE "library_quota_reservations"
  SET "state" = CASE WHEN NEW."state" = 'committed' THEN 'committed' ELSE 'released' END, "updated_at" = now()
  WHERE "workspace_id" = NEW."workspace_id" AND "state" = 'active'
    AND (
      "request_id" = 'upload:' || NEW."id"::text
      -- Once the project commits, only library_copy may settle its hold, even after a stale cancellation.
      OR ("request_id" = 'project-upload:' || NEW."id"::text
          AND OLD."state" IN ('issued', 'uploaded', 'processing')
          AND NEW."state" IN ('failed', 'expired'))
    );
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
