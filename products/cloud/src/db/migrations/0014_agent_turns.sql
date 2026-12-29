CREATE TABLE "agent_turns" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"chat_id" varchar(200) NOT NULL,
	"holder" varchar(200),
	"heartbeat_at" timestamp with time zone,
	"grant_id" varchar(200),
	"grant_sealed" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_agent_turns" PRIMARY KEY("workspace_id","user_id","chat_id")
);--> statement-breakpoint
ALTER TABLE "agent_turns" ADD CONSTRAINT "agent_turns_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD CONSTRAINT "agent_turns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_agent_turns_detached" ON "agent_turns" USING btree ("heartbeat_at") WHERE "agent_turns"."grant_id" IS NOT NULL;
