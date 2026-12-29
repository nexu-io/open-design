-- Enforce single-workspace binding per bot identity (OPEND-9170 Scheme A, additive & rolling-deploy-safe).
ALTER TABLE "channels" ADD COLUMN IF NOT EXISTS "bot_unique_key" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_channels_platform_bot_unique_key"
  ON "channels" ("platform", "bot_unique_key")
  WHERE "bot_unique_key" IS NOT NULL;
