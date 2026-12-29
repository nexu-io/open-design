CREATE TABLE IF NOT EXISTS "html_community_submissions" (
  "id" text PRIMARY KEY NOT NULL,
  "slug" text NOT NULL,
  "author_id" text NOT NULL,
  "author_name" text NOT NULL,
  "author_handle" text,
  "author_avatar" text,
  "title" text NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "category" varchar(32) NOT NULL,
  "tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "source_kind" varchar(32) DEFAULT 'user-published' NOT NULL,
  "deployment_mode" varchar(32) DEFAULT 'cloud' NOT NULL,
  "share_url" text NOT NULL,
  "preview_url" text NOT NULL,
  "cover_url" text,
  "source_repo_url" text,
  "source_license" text,
  "visibility" varchar(16) DEFAULT 'public' NOT NULL,
  "moderation_status" varchar(16) DEFAULT 'pending' NOT NULL,
  "moderation_reason" text,
  "reviewed_at" timestamp with time zone,
  "editorial_rank" integer,
  "show_share_shell" boolean DEFAULT false NOT NULL,
  "snapshot_revision" text,
  "content_fingerprint" text,
  "file_count" integer DEFAULT 0 NOT NULL,
  "total_bytes" bigint DEFAULT 0 NOT NULL,
  "allow_remix" boolean DEFAULT true NOT NULL,
  "remix_of_id" text,
  "quality_score" double precision DEFAULT 70 NOT NULL,
  "entry_path" text,
  "web_publish_json" jsonb,
  "preflight_json" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "published_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "chk_html_community_visibility" CHECK ("visibility" IN ('public', 'unlisted', 'private')),
  CONSTRAINT "chk_html_community_moderation_status" CHECK ("moderation_status" IN ('none', 'pending', 'approved', 'featured', 'rejected', 'taken_down'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_html_community_submissions_slug" ON "html_community_submissions" ("slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_html_community_submissions_public_feed" ON "html_community_submissions" ("visibility", "moderation_status", "published_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_html_community_submissions_author" ON "html_community_submissions" ("author_id", "updated_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_html_community_submissions_author_created" ON "html_community_submissions" ("author_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_html_community_submissions_category" ON "html_community_submissions" ("category", "published_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_html_community_submissions_fingerprint" ON "html_community_submissions" ("content_fingerprint") WHERE "content_fingerprint" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "html_community_stats" (
  "item_id" text PRIMARY KEY NOT NULL,
  "views" integer DEFAULT 0 NOT NULL,
  "plays" integer DEFAULT 0 NOT NULL,
  "likes" integer DEFAULT 0 NOT NULL,
  "remixes" integer DEFAULT 0 NOT NULL,
  "comments" integer DEFAULT 0 NOT NULL,
  "shares" integer DEFAULT 0 NOT NULL,
  "reactions_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "chk_html_community_stats_nonneg" CHECK ("views" >= 0 AND "plays" >= 0 AND "likes" >= 0 AND "remixes" >= 0 AND "comments" >= 0 AND "shares" >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "html_community_comments" (
  "id" text PRIMARY KEY NOT NULL,
  "item_id" text NOT NULL,
  "parent_id" text,
  "author_id" text NOT NULL,
  "author_name" text NOT NULL,
  "body" text NOT NULL,
  "anchor_x" double precision,
  "anchor_y" double precision,
  "anchor_label" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_html_community_comments_item_created" ON "html_community_comments" ("item_id", "created_at" ASC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "html_community_profiles" (
  "user_id" text PRIMARY KEY NOT NULL,
  "display_name" text NOT NULL,
  "handle" text NOT NULL,
  "bio" text DEFAULT '' NOT NULL,
  "website" text,
  "avatar_url" text,
  "cover_url" text,
  "cover_preset" varchar(32) DEFAULT 'aurora' NOT NULL,
  "liked_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "bookmarked_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "not_interested_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "reactions_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "follows_json" jsonb DEFAULT '{"categories":[],"topics":[],"authors":[]}'::jsonb NOT NULL,
  "engagements_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_html_community_profiles_handle" ON "html_community_profiles" (lower("handle"));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "html_community_moderation_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "item_id" text NOT NULL,
  "decision" varchar(16) NOT NULL,
  "reason" text,
  "actor_id" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "chk_html_community_moderation_decision" CHECK ("decision" IN ('approved', 'featured', 'rejected', 'pending', 'taken_down'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_html_community_moderation_log_item" ON "html_community_moderation_log" ("item_id", "created_at" DESC);
