ALTER TABLE "design_projects" ADD COLUMN "comments" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE TABLE "design_exports" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"export_id" varchar(64) NOT NULL,
	"project_id" varchar(64) NOT NULL,
	"format" varchar(32) NOT NULL,
	"shelf_project_id" varchar(128) NOT NULL,
	"shelf_path" varchar(512) NOT NULL,
	"shelf_revision" varchar(128) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_design_exports" PRIMARY KEY("workspace_id","user_id","export_id")
);--> statement-breakpoint
ALTER TABLE "design_exports" ADD CONSTRAINT "fk_design_exports_project" FOREIGN KEY ("workspace_id","user_id","project_id") REFERENCES "public"."design_projects"("workspace_id","user_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_design_exports_project_format" ON "design_exports" USING btree ("workspace_id","user_id","project_id","format","created_at");
