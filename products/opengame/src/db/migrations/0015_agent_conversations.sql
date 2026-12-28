CREATE TABLE "agent_chats" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"chat_id" varchar(200) NOT NULL,
	"version" integer NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_agent_chats" PRIMARY KEY("workspace_id","user_id","chat_id")
);--> statement-breakpoint
CREATE TABLE "agent_chat_messages" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"chat_id" varchar(200) NOT NULL,
	"message_id" varchar(300) NOT NULL,
	"position" integer NOT NULL,
	"data" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_agent_chat_messages" PRIMARY KEY("workspace_id","user_id","chat_id","message_id")
);--> statement-breakpoint
CREATE TABLE "agent_preferences" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"data" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_agent_preferences" PRIMARY KEY("workspace_id","user_id")
);--> statement-breakpoint
CREATE TABLE "agent_uploads" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"upload_id" varchar(200) NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_agent_uploads" PRIMARY KEY("workspace_id","user_id","upload_id")
);--> statement-breakpoint
ALTER TABLE "agent_chats" ADD CONSTRAINT "agent_chats_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_chats" ADD CONSTRAINT "agent_chats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_chat_messages" ADD CONSTRAINT "agent_chat_messages_chat_fk" FOREIGN KEY ("workspace_id","user_id","chat_id") REFERENCES "public"."agent_chats"("workspace_id","user_id","chat_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_preferences" ADD CONSTRAINT "agent_preferences_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_preferences" ADD CONSTRAINT "agent_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_uploads" ADD CONSTRAINT "agent_uploads_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_uploads" ADD CONSTRAINT "agent_uploads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
