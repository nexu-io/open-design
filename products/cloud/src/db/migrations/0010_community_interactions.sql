CREATE TABLE "community_marks" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "item_id" text NOT NULL,
  "mark" text NOT NULL,
  PRIMARY KEY ("user_id", "item_id", "mark")
);
--> statement-breakpoint
CREATE INDEX "idx_community_marks_item" ON "community_marks" ("item_id");
--> statement-breakpoint
CREATE TABLE "community_follows" (
  "user_id" uuid PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "follows" jsonb NOT NULL
);
