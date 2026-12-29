-- Multi-platform bot channels for Super Agent (additive, rolling-deploy-safe).
CREATE TABLE IF NOT EXISTS "channels" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
  "owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "platform" text NOT NULL,
  "name" text NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "transport" text NOT NULL,
  "config_json" jsonb NOT NULL,
  "credentials_key_version" integer DEFAULT 1 NOT NULL,
  "credentials_encrypted" text NOT NULL,
  "webhook_secret_hash" text,
  "bot_identity_json" jsonb,
  "status" text DEFAULT 'disconnected' NOT NULL,
  "last_error" text,
  "last_connected_at" timestamp with time zone,
  "last_event_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_channels_workspace_owner" ON "channels" ("workspace_id", "owner_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_channels_enabled_transport" ON "channels" ("enabled", "transport");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "channel_sessions" (
  "channel_id" uuid NOT NULL REFERENCES "channels"("id") ON DELETE cascade,
  "external_thread_key" text NOT NULL,
  "external_chat_id" text NOT NULL,
  "external_sender_id" text NOT NULL,
  "external_sender_name" text,
  "super_agent_chat_id" text NOT NULL,
  "context_meta_json" jsonb,
  "last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "channel_sessions_channel_id_external_thread_key_pk" PRIMARY KEY ("channel_id", "external_thread_key")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_channel_sessions_last_msg" ON "channel_sessions" ("channel_id", "last_message_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "channel_pairings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "channel_id" uuid NOT NULL REFERENCES "channels"("id") ON DELETE cascade,
  "kind" text NOT NULL,
  "code" text NOT NULL,
  "external_sender_id" text,
  "external_sender_name" text,
  "role" text DEFAULT 'collaborator' NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_channel_pairings_channel_code" ON "channel_pairings" ("channel_id", "code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_channel_pairings_channel_status" ON "channel_pairings" ("channel_id", "status", "created_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "channel_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "channel_id" uuid NOT NULL REFERENCES "channels"("id") ON DELETE cascade,
  "external_event_id" text,
  "direction" text NOT NULL,
  "external_chat_id" text NOT NULL,
  "external_sender_id" text,
  "super_agent_chat_id" text,
  "summary" text NOT NULL,
  "status" text NOT NULL,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_channel_messages_channel_created" ON "channel_messages" ("channel_id", "created_at" DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_channel_messages_channel_event" ON "channel_messages" ("channel_id", "external_event_id") WHERE "external_event_id" IS NOT NULL;
