-- The projects each Agent conversation works on; they decide what its Pilot session mounts (OPEND-6489).
CREATE TABLE "agent_chat_projects" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"chat_id" varchar(200) NOT NULL,
	"studio" varchar(16) NOT NULL,
	"project_id" varchar(200) NOT NULL,
	"shelf_project_id" varchar(200),
	"access" varchar(2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_agent_chat_projects" PRIMARY KEY("workspace_id","user_id","chat_id","studio","project_id"),
	CONSTRAINT "chk_agent_chat_projects_studio" CHECK ("agent_chat_projects"."studio" IN ('game', 'design', 'motion')),
	CONSTRAINT "chk_agent_chat_projects_access" CHECK ("agent_chat_projects"."access" IN ('rw', 'ro'))
);--> statement-breakpoint
ALTER TABLE "agent_chat_projects" ADD CONSTRAINT "agent_chat_projects_chat_fk" FOREIGN KEY ("workspace_id","user_id","chat_id") REFERENCES "public"."agent_chats"("workspace_id","user_id","chat_id") ON DELETE cascade ON UPDATE no action;
