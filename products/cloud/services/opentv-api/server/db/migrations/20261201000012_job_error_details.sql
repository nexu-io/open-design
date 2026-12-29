-- Persist sanitized failure diagnostics on generation & stitch jobs so queue UI and API
-- never present opaque bare "failed" statuses (OPEND-8353).
ALTER TABLE tv_jobs ADD COLUMN IF NOT EXISTS error_code text;
ALTER TABLE tv_jobs ADD COLUMN IF NOT EXISTS error_message text;
