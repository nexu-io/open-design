-- Nullable for historical rows and old replicas during rollout. No new event fields.
ALTER TABLE "tracking_turn_runs"
  ADD COLUMN "pilot_external" boolean,
  ADD COLUMN "delivered_at" timestamp with time zone,
  ADD COLUMN "delivery_kinds" text[];
