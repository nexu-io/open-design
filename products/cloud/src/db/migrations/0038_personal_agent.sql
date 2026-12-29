-- Persistent Personal Agent (Odi) archive, rolling compactions, white-box memory, schedules, and audit logs.
-- Strictly additive & rolling-deploy-safe.
CREATE TABLE IF NOT EXISTS "personal_agent_profiles" (
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
  "owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "name_customized" boolean DEFAULT false NOT NULL,
  "persona" text NOT NULL,
  "active_worker_chat_id" text,
  "compacted_digest" text,
  "compacted_through_message_id" text,
  "compacted_message_count" integer DEFAULT 0 NOT NULL,
  "compaction_count" integer DEFAULT 0 NOT NULL,
  "last_compacted_at" timestamp with time zone,
  "paused" boolean DEFAULT false NOT NULL,
  "proactive_push_enabled" boolean DEFAULT true NOT NULL,
  "brief_prefs_json" jsonb DEFAULT '{"dismissedIds":[],"feedback":{}}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "pk_personal_agent_profiles" PRIMARY KEY ("workspace_id", "owner_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "personal_agent_messages" (
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
  "owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "id" text NOT NULL,
  "seq" bigserial NOT NULL,
  "role" text NOT NULL,
  "title" text,
  "text" text NOT NULL,
  "source_kind" text NOT NULL,
  "source_platform" text,
  "worker_chat_id" text,
  "proactive" boolean DEFAULT false NOT NULL,
  "has_artifacts" boolean DEFAULT false NOT NULL,
  "data_json" jsonb NOT NULL,
  "search_text" text NOT NULL,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "pk_personal_agent_messages" PRIMARY KEY ("workspace_id", "owner_id", "id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pa_messages_owner_seq" ON "personal_agent_messages" ("workspace_id", "owner_id", "seq" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pa_messages_owner_created" ON "personal_agent_messages" ("workspace_id", "owner_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pa_messages_owner_platform" ON "personal_agent_messages" ("workspace_id", "owner_id", "source_platform");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pa_messages_owner_worker" ON "personal_agent_messages" ("workspace_id", "owner_id", "worker_chat_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "personal_agent_compactions" (
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
  "owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "id" text NOT NULL,
  "seq" bigserial NOT NULL,
  "summary" text NOT NULL,
  "covered_count" integer NOT NULL,
  "from_message_id" text NOT NULL,
  "to_message_id" text NOT NULL,
  "from_created_at" timestamp with time zone NOT NULL,
  "to_created_at" timestamp with time zone NOT NULL,
  "mode" text NOT NULL,
  "trigger" text NOT NULL,
  "focus" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "pk_personal_agent_compactions" PRIMARY KEY ("workspace_id", "owner_id", "id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pa_compactions_owner_seq" ON "personal_agent_compactions" ("workspace_id", "owner_id", "seq" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "personal_agent_memories" (
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
  "owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "id" text NOT NULL,
  "scope" text NOT NULL,
  "key" text NOT NULL,
  "key_lower" text NOT NULL,
  "content" text NOT NULL,
  "origin" text DEFAULT 'manual' NOT NULL,
  "source_label" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "pk_personal_agent_memories" PRIMARY KEY ("workspace_id", "owner_id", "id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_pa_memories_owner_scope_key" ON "personal_agent_memories" ("workspace_id", "owner_id", "scope", "key_lower");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "personal_agent_activities" (
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
  "owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "id" text NOT NULL,
  "kind" text NOT NULL,
  "title" text NOT NULL,
  "summary" text NOT NULL,
  "status" text NOT NULL,
  "chat_id" text,
  "platform" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "pk_personal_agent_activities" PRIMARY KEY ("workspace_id", "owner_id", "id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pa_activities_owner_updated" ON "personal_agent_activities" ("workspace_id", "owner_id", "updated_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "personal_agent_schedules" (
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
  "owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "id" text NOT NULL,
  "preset_id" text,
  "title" text NOT NULL,
  "description" text NOT NULL,
  "prompt" text NOT NULL,
  "kind" text NOT NULL,
  "cadence" text NOT NULL,
  "schedule_label" text NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "target_platform" text,
  "last_run_at" timestamp with time zone,
  "next_run_at" timestamp with time zone,
  "run_count" integer DEFAULT 0 NOT NULL,
  "last_worker_chat_id" text,
  "last_result_summary" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "pk_personal_agent_schedules" PRIMARY KEY ("workspace_id", "owner_id", "id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pa_schedules_owner_updated" ON "personal_agent_schedules" ("workspace_id", "owner_id", "updated_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "personal_agent_audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
  "owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "action" text NOT NULL,
  "actor_source" text NOT NULL,
  "target_id" text,
  "outcome" text NOT NULL,
  "detail_json" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pa_audit_owner_created" ON "personal_agent_audit_logs" ("workspace_id", "owner_id", "created_at" DESC);
