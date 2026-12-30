-- An earlier HTML journal used the deployment migration timestamp for SEO.
-- Drizzle skips that timestamp on upgrade. Never backfill an existing ledger:
-- its rows have independent IDs and a second backfill would double-count usage.
DO $repair$
BEGIN
  IF to_regclass('html_community_deployments') IS NULL THEN
    CREATE TABLE html_community_deployments (
      id text PRIMARY KEY NOT NULL,
      author_id text NOT NULL,
      deployed_at timestamp with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX idx_html_community_deployments_author_time
      ON html_community_deployments (author_id, deployed_at);
    INSERT INTO html_community_deployments (id, author_id, deployed_at)
      SELECT id, author_id, created_at FROM html_community_submissions
      WHERE created_at >= now() - interval '24 hours';
  END IF;
END
$repair$;
