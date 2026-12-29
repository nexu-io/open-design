CREATE TABLE "scenario_runs" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"run_id" varchar(64) NOT NULL,
	"scenario_id" varchar(64) NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"archived_at" bigint,
	"updated_at_ms" bigint NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_scenario_runs" PRIMARY KEY("workspace_id","user_id","run_id")
);
--> statement-breakpoint
CREATE TABLE "scenario_bundles" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"bundle_id" varchar(64) NOT NULL,
	"run_id" varchar(64) NOT NULL,
	"filename" varchar(256) NOT NULL,
	"storage_key" varchar(512) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_scenario_bundles" PRIMARY KEY("workspace_id","user_id","bundle_id")
);
--> statement-breakpoint
ALTER TABLE "scenario_runs" ADD CONSTRAINT "scenario_runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "scenario_runs" ADD CONSTRAINT "scenario_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "scenario_bundles" ADD CONSTRAINT "fk_scenario_bundles_run" FOREIGN KEY ("workspace_id","user_id","run_id") REFERENCES "public"."scenario_runs"("workspace_id","user_id","run_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_scenario_runs_owner_updated" ON "scenario_runs" USING btree ("workspace_id","user_id","updated_at_ms");
--> statement-breakpoint
CREATE INDEX "idx_scenario_runs_owner_scenario" ON "scenario_runs" USING btree ("workspace_id","user_id","scenario_id","updated_at_ms");
--> statement-breakpoint
CREATE INDEX "idx_scenario_bundles_run_created" ON "scenario_bundles" USING btree ("workspace_id","user_id","run_id","created_at");
