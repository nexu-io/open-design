CREATE TABLE "studio_products" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"product_id" varchar(64) NOT NULL,
	"name" varchar(200) NOT NULL,
	"url" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"images" jsonb NOT NULL,
	"created_at_ms" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_studio_products" PRIMARY KEY("workspace_id","user_id","product_id")
);
--> statement-breakpoint
ALTER TABLE "studio_products" ADD CONSTRAINT "studio_products_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_products" ADD CONSTRAINT "studio_products_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_studio_products_owner_created" ON "studio_products" USING btree ("workspace_id","user_id","created_at_ms");
