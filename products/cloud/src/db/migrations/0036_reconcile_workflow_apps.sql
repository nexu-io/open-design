-- Reconcile the forked 0034 timestamp between main (0034_workflow_apps) and
-- cloud/opendesign (formerly 0034_workspace_resource_visibility, now 0035).
-- Drizzle skips migrations whose timestamp is <= the latest applied watermark, so a
-- cloud/opendesign database already at 1798531200000 skips 0034_workflow_apps and
-- receives these idempotent DDL statements here instead.
CREATE TABLE IF NOT EXISTS "workflow_apps" (
	"slug" varchar(80) PRIMARY KEY NOT NULL,
	"workspace_id" uuid REFERENCES "public"."workspaces"("id") ON DELETE cascade,
	"created_by_user_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
	"name" varchar(200) NOT NULL,
	"headline" varchar(300) NOT NULL DEFAULT '',
	"subtitle" text NOT NULL DEFAULT '',
	"category" varchar(80) NOT NULL DEFAULT 'Custom App',
	"ui_mode" varchar(32) NOT NULL DEFAULT 'schema_form',
	"orchestrator_kind" varchar(32) NOT NULL DEFAULT 'atomic_chain',
	"design_share_slug" varchar(128),
	"config" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"visibility" varchar(32) NOT NULL DEFAULT 'unlisted_link',
	"published" boolean NOT NULL DEFAULT true,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workflow_apps_workspace" ON "workflow_apps" USING btree ("workspace_id", "updated_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workflow_app_runs" (
	"workspace_id" uuid NOT NULL REFERENCES "public"."workspaces"("id") ON DELETE cascade,
	"user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"run_id" varchar(64) NOT NULL,
	"batch_id" varchar(64) NOT NULL,
	"app_slug" varchar(80) NOT NULL,
	"title" varchar(200) NOT NULL,
	"mode" varchar(32) NOT NULL DEFAULT 'auto',
	"status" varchar(32) NOT NULL DEFAULT 'queued',
	"current_step" varchar(64) NOT NULL DEFAULT 'queued',
	"input" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"state" jsonb NOT NULL DEFAULT '{}'::jsonb,
	"actor_snapshot" jsonb,
	"error_message" text,
	"credits_charged" integer NOT NULL DEFAULT 0,
	"lease_owner" varchar(128),
	"lease_until" timestamp with time zone,
	"created_at_ms" bigint NOT NULL,
	"updated_at_ms" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_workflow_app_runs" PRIMARY KEY("workspace_id", "run_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workflow_app_runs_owner_app" ON "workflow_app_runs" USING btree ("workspace_id", "user_id", "app_slug", "created_at_ms");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workflow_app_runs_worker_poll" ON "workflow_app_runs" USING btree ("status", "lease_until", "updated_at_ms");
