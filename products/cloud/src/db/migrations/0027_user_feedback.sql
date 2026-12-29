CREATE TABLE "user_feedback" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "request_id" uuid NOT NULL UNIQUE,
  "request_hash" text NOT NULL,
  "user_id" text,
  "user_email" text,
  "user_name" text,
  "plan" text,
  "message" text NOT NULL,
  "source" text,
  "source_detail" text,
  "contact" text,
  "client_type" text NOT NULL,
  "app_version" text,
  "page_path" text,
  "locale" text NOT NULL,
  "region_profile" text NOT NULL,
  "distinct_id" text,
  "device_id" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "sync_status" text DEFAULT 'pending' NOT NULL,
  "sync_attempts" integer DEFAULT 0 NOT NULL,
  "next_retry_at" timestamptz DEFAULT now() NOT NULL,
  "last_sync_error" text,
  "feishu_record_id" text,
  "synced_at" timestamptz
);
--> statement-breakpoint
CREATE INDEX "idx_user_feedback_user_created" ON "user_feedback" ("user_id", "created_at");
--> statement-breakpoint
CREATE INDEX "idx_user_feedback_sync_due" ON "user_feedback" ("sync_status", "next_retry_at");
