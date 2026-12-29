CREATE TABLE "pilot_turn_grants" (
  "turn_id" varchar(200) PRIMARY KEY NOT NULL,
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "game_id" varchar(200) NOT NULL,
  "chat_id" varchar(200) NOT NULL,
  "refresh_nonce_hash" char(64) NOT NULL,
  "generation" integer DEFAULT 0 NOT NULL,
  "rotated_at" timestamptz,
  "expires_at" timestamptz NOT NULL,
  "revoked_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_pilot_turn_grants_expires" ON "pilot_turn_grants" USING btree ("expires_at");
