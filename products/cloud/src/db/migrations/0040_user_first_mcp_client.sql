ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "first_mcp_client" varchar(64);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "first_mcp_connected_at" timestamp with time zone;
