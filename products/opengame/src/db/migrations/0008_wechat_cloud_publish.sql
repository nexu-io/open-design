CREATE TABLE "wechat_credentials" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL,
  "owner_id" uuid NOT NULL,
  "appid" text NOT NULL,
  "encrypted_private_key" text NOT NULL,
  "key_version" integer NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  UNIQUE ("workspace_id", "owner_id", "appid")
);
--> statement-breakpoint
CREATE TABLE "wechat_publish_states" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL,
  "owner_id" uuid NOT NULL,
  "game_id" text NOT NULL,
  "appid" text,
  "confirmed_steps" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "ip_check" jsonb,
  "preview_info" jsonb,
  "upload_info" jsonb,
  "uploaded_version" text,
  "key_rejected" jsonb,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  UNIQUE ("workspace_id", "game_id")
);
