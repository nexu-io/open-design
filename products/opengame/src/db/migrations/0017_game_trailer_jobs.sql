-- Gameplay trailer progress is kept in jobs, so every API replica shows it without a data disk (OPEND-6399).
ALTER TABLE "jobs" DROP CONSTRAINT "chk_jobs_kind";--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "chk_jobs_kind" CHECK ("jobs"."kind" IN ('export_render', 'media_generate', 'media_ingest', 'media_thumbnail', 'archive_export', 'archive_import', 'game_trailer'));
