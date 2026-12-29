ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "workspace_type" varchar(16) NOT NULL DEFAULT 'personal';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "work_usable_milestones" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "work_id" varchar(128) NOT NULL,
  "work_type" varchar(32) NOT NULL,
  "usable_seq" integer NOT NULL,
  "dedup_key" varchar(200) NOT NULL,
  "verification" varchar(32) NOT NULL,
  "has_manual_edit" boolean,
  "chat_id" varchar(128),
  "turn_id" varchar(128),
  "since_created_ms" bigint DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_work_usable_milestones_seq" ON "work_usable_milestones" USING btree ("work_id","usable_seq");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_work_usable_milestones_dedup" ON "work_usable_milestones" USING btree ("work_id","dedup_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_work_usable_milestones_work" ON "work_usable_milestones" USING btree ("work_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "work_feedback" (
  "feedback_id" varchar(128) PRIMARY KEY NOT NULL,
  "latest_submission_id" varchar(128) NOT NULL,
  "feedback_scene" varchar(16) NOT NULL,
  "action" varchar(16) NOT NULL,
  "rating" varchar(16),
  "score" integer,
  "reason_tags" text[],
  "has_note" boolean DEFAULT false NOT NULL,
  "note" text,
  "work_id" varchar(128),
  "work_type" varchar(32) DEFAULT 'none' NOT NULL,
  "chat_id" varchar(128),
  "turn_id" varchar(128),
  "export_id" varchar(128),
  "account_id" varchar(128),
  "workspace_id" varchar(128),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "chk_work_feedback_scene" CHECK ("work_feedback"."feedback_scene" IN ('turn', 'export', 'work')),
  CONSTRAINT "chk_work_feedback_action" CHECK ("work_feedback"."action" IN ('rate', 'update', 'clear'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_work_feedback_work" ON "work_feedback" USING btree ("work_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_work_feedback_turn" ON "work_feedback" USING btree ("turn_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tracking_works" (
  "work_id" varchar(128) PRIMARY KEY NOT NULL,
  "work_type" varchar(32) NOT NULL DEFAULT 'none',
  "studio" varchar(32) NOT NULL DEFAULT 'none',
  "author_account_id" varchar(128),
  "workspace_id" varchar(128),
  "create_mode" varchar(32) NOT NULL,
  "template_id" varchar(128),
  "source_work_id" varchar(128),
  "work_sub_category" varchar(64),
  "first_usable_at" timestamp with time zone,
  "usable_count" integer DEFAULT 0 NOT NULL,
  "has_manual_edit" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tracking_works_author" ON "tracking_works" USING btree ("author_account_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tracking_works_workspace" ON "tracking_works" USING btree ("workspace_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tracking_works_created" ON "tracking_works" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tracking_works_created_work" ON "tracking_works" USING btree ("created_at" DESC, "work_id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tracking_works_updated_work" ON "tracking_works" USING btree ("updated_at" ASC, "work_id" ASC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_game_web_publications_published_id" ON "game_web_publications" USING btree ("published_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_game_web_publications_updated_id" ON "game_web_publications" USING btree ("updated_at" ASC, "id" ASC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_wechat_publish_states_uploaded_updated_id" ON "wechat_publish_states" USING btree ("updated_at" DESC, "id" DESC) WHERE "upload_info" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tracking_turn_runs" (
  "turn_id" varchar(128) PRIMARY KEY NOT NULL,
  "chat_id" varchar(128) NOT NULL,
  "work_id" varchar(128),
  "work_type" varchar(32) DEFAULT 'none' NOT NULL,
  "studio" varchar(32) DEFAULT 'none' NOT NULL,
  "turn_index" integer DEFAULT 1 NOT NULL,
  "account_id" varchar(128),
  "workspace_id" varchar(128),
  "workspace_type" varchar(16) DEFAULT 'personal' NOT NULL,
  "trace_id" varchar(128) NOT NULL,
  "is_work_usable_before_turn" boolean DEFAULT false NOT NULL,
  "attachment_count" integer DEFAULT 0 NOT NULL,
  "attachment_kinds" text[],
  "status" varchar(16) DEFAULT 'running' NOT NULL,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
  "settled_at" timestamp with time zone,
  CONSTRAINT "chk_tracking_turn_runs_status" CHECK ("tracking_turn_runs"."status" IN ('running', 'settled', 'lost'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tracking_turn_runs_status_hb" ON "tracking_turn_runs" USING btree ("status","heartbeat_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tracking_turn_runs_chat" ON "tracking_turn_runs" USING btree ("chat_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tracking_turn_runs_settled" ON "tracking_turn_runs" USING btree ("settled_at") WHERE "settled_at" IS NOT NULL;
