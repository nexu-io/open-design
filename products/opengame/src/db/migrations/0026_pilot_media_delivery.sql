-- Optional evidence on the existing settlement write. Historical turns have no role data.
ALTER TABLE "tracking_turn_runs"
  ADD COLUMN "declared_kinds" text[],
  ADD COLUMN "confirmed_kinds" text[];
