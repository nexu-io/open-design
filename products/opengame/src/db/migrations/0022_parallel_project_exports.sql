-- Each explicit export is its own task; a project may queue several exports at once (OPEND-6731).
-- Request retries stay deduplicated by uq_jobs_workspace_idempotency.
DROP INDEX IF EXISTS "uq_jobs_active_export_per_project";
