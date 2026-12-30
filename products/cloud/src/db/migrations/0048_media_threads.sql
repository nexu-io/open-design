CREATE TABLE IF NOT EXISTS media_threads (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thread_id varchar(200) NOT NULL,
  title varchar(200),
  pinned boolean NOT NULL DEFAULT false,
  turns jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_media_threads PRIMARY KEY (workspace_id, user_id, thread_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_media_threads_owner_updated
  ON media_threads (workspace_id, user_id, pinned DESC, updated_at DESC);
