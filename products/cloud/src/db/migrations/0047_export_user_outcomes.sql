CREATE INDEX IF NOT EXISTS "idx_jobs_export_user_outcomes"
  ON "jobs" (("input_payload" ->> 'userId'), "terminal_at" DESC, "id" DESC)
  WHERE "kind" = 'export_render' AND "terminal_at" IS NOT NULL;
