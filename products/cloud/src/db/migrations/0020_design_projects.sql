CREATE TABLE "design_projects" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" varchar(64) NOT NULL,
	"current_version_id" varchar(64),
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_design_projects" PRIMARY KEY("workspace_id","user_id","project_id")
);--> statement-breakpoint
CREATE TABLE "design_project_versions" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" varchar(64) NOT NULL,
	"version_id" varchar(64) NOT NULL,
	"number" integer NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_design_project_versions" PRIMARY KEY("workspace_id","user_id","project_id","version_id")
);--> statement-breakpoint
ALTER TABLE "design_projects" ADD CONSTRAINT "design_projects_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_projects" ADD CONSTRAINT "design_projects_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_project_versions" ADD CONSTRAINT "fk_design_project_versions_project" FOREIGN KEY ("workspace_id","user_id","project_id") REFERENCES "public"."design_projects"("workspace_id","user_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_design_project_versions_number" ON "design_project_versions" USING btree ("workspace_id","user_id","project_id","number");
