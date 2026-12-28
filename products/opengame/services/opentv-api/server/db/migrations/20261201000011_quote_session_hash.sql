-- Persist the confirming user's session_sha256 on confirmed quotes so internal
-- produce/retake dispatch plans carry a verified tv_auth_sessions hash for worker checks.
ALTER TABLE tv_quote_confirmations
  ADD COLUMN IF NOT EXISTS session_sha256 text
    CHECK (session_sha256 IS NULL OR session_sha256 ~ '^[a-f0-9]{64}$');
