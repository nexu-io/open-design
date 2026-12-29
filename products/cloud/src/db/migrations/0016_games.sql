CREATE TABLE "games" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"game_id" varchar(160) NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_games" PRIMARY KEY("workspace_id","user_id","game_id")
);--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_games_game_id" ON "games" USING btree ("game_id");
