CREATE TABLE "game_web_publications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "game_id" text NOT NULL,
  "workspace_id" uuid NOT NULL,
  "owner_id" uuid NOT NULL,
  "target_kind" text DEFAULT 'game' NOT NULL,
  "slug" uuid NOT NULL CONSTRAINT "game_web_publications_slug_unique" UNIQUE,
  "frozen_revision" text NOT NULL,
  "shelf_project_id" text,
  "title" text NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "status" text NOT NULL CONSTRAINT "game_web_publications_status" CHECK ("status" IN ('published', 'stopped')),
  "file_count" integer NOT NULL,
  "total_bytes" bigint NOT NULL,
  "published_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "game_web_publications_game_id_target_kind_unique" UNIQUE ("game_id", "target_kind")
);
