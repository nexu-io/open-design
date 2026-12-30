-- Quota history must survive submission removal and include every new version.
-- Backfill only when this migration creates the ledger. Existing rows have
-- independent IDs, so a second backfill would double-count usage.
DO $ledger$
BEGIN
  IF to_regclass('html_community_deployments') IS NULL THEN
    CREATE TABLE "html_community_deployments" (
      "id" text PRIMARY KEY NOT NULL,
      "author_id" text NOT NULL,
      "deployed_at" timestamp with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX "idx_html_community_deployments_author_time"
      ON "html_community_deployments" ("author_id", "deployed_at");
    INSERT INTO "html_community_deployments" ("id", "author_id", "deployed_at")
      SELECT "id", "author_id", "created_at" FROM "html_community_submissions"
      WHERE "created_at" >= now() - interval '24 hours';
  END IF;
END
$ledger$;
